const mongoose = require("mongoose");
const crypto = require("crypto");

const Wallet = require("../models/WalletModel");
const WalletTransaction = require("../models/WalletTransactionModel");

const Strategy = require("../models/StrategyModel");
const StrategyPool = require("../models/StrategyPoolModel");

const Investment = require("../models/InvestmentModel");
const PoolTransaction = require("../models/PoolTransactionModel");
const PerformanceSnapshot = require("../models/PerformanceSnapshotModel");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =========================================
   CONSTANTS
========================================= */

const UNIT_SCALE = 100000000n;

// Converts cents and an 8-decimal NAV into
// units stored at 8 decimal places.
const UNIT_ALLOCATION_NUMERATOR = 100000000000000n;

const MAX_VALUATION_AGE_MS = 24 * 60 * 60 * 1000;

/* =========================================
   DECIMAL HELPERS
========================================= */

const parseCents = (value) => {
  const amount = String(value);

  if (!/^\d+(\.\d{1,2})?$/.test(amount)) {
    throw new AppError("Invalid monetary amount.", 400);
  }

  const [whole, fraction = ""] = amount.split(".");

  return BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
};

const parseSignedCents = (value) => {
  const amount = String(value);

  if (!/^-?\d+(\.\d{1,2})?$/.test(amount)) {
    throw new AppError("Invalid pool accounting amount.", 409);
  }

  const negative = amount.startsWith("-");
  const unsigned = negative ? amount.slice(1) : amount;

  const [whole, fraction = ""] = unsigned.split(".");

  const result = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));

  return negative ? -result : result;
};

const formatCents = (value) => {
  const negative = value < 0n;
  const absolute = negative ? -value : value;

  const whole = absolute / 100n;
  const fraction = String(absolute % 100n).padStart(2, "0");

  return `${negative ? "-" : ""}${whole}.${fraction}`;
};

const parseUnits = (value) => {
  const amount = String(value);

  if (!/^\d+(\.\d{1,8})?$/.test(amount)) {
    throw new AppError("Invalid investment unit value.", 409);
  }

  const [whole, fraction = ""] = amount.split(".");

  return (
    BigInt(whole) * UNIT_SCALE + BigInt((fraction + "00000000").slice(0, 8))
  );
};

const formatUnits = (value) => {
  const negative = value < 0n;
  const absolute = negative ? -value : value;

  const whole = absolute / UNIT_SCALE;
  const fraction = String(absolute % UNIT_SCALE).padStart(8, "0");

  return `${negative ? "-" : ""}${whole}.${fraction}`;
};

const toDecimal128 = (value) => mongoose.Types.Decimal128.fromString(value);

const generateReference = (prefix) => {
  const random = crypto.randomBytes(4).toString("hex").toUpperCase();

  return `${prefix}-${Date.now()}-${random}`;
};

/* =========================================
   POOL ACCOUNTING VALIDATION
========================================= */

const validatePoolAccounting = (pool) => {
  const cash = parseCents(pool.cashBalance.toString());

  const positions = parseCents(pool.openPositionsMarketValue.toString());

  const otherAssets = parseCents(pool.otherAssets.toString());

  const liabilities = parseCents(pool.liabilities.toString());

  const managementFees = parseCents(pool.accruedManagementFees.toString());

  const performanceFees = parseCents(pool.accruedPerformanceFees.toString());

  const calculatedNAV =
    cash +
    positions +
    otherAssets -
    liabilities -
    managementFees -
    performanceFees;

  const recordedNAV = parseCents(pool.netAssetValue.toString());

  if (calculatedNAV !== recordedNAV) {
    throw new AppError(
      "Pool assets and liabilities do not reconcile with its recorded NAV. Reconciliation is required.",
      409,
    );
  }

  if (recordedNAV <= 0n) {
    throw new AppError(
      "The strategy pool does not have a valid positive NAV.",
      409,
    );
  }

  return {
    cash,
    recordedNAV,
  };
};

/* =========================================
   INITIAL POOL VALIDATION

   A new pool may use its initial $1 NAV
   only when all opening accounting balances
   are genuinely zero.
========================================= */

const validateInitialPool = async (pool, session) => {
  const zeroMoneyFields = [
    "totalSubscriptions",
    "totalRedemptions",
    "cashBalance",
    "openPositionsMarketValue",
    "otherAssets",
    "liabilities",
    "accruedManagementFees",
    "accruedPerformanceFees",
    "netAssetValue",
  ];

  for (const field of zeroMoneyFields) {
    if (parseCents(pool[field].toString()) !== 0n) {
      throw new AppError(
        "The initial strategy pool contains existing balances. Reconciliation is required.",
        409,
      );
    }
  }

  if (
    parseSignedCents(pool.realizedProfitLoss.toString()) !== 0n ||
    parseSignedCents(pool.unrealizedProfitLoss.toString()) !== 0n
  ) {
    throw new AppError(
      "The initial strategy pool contains profit or loss records. Reconciliation is required.",
      409,
    );
  }

  const units = parseUnits(pool.totalUnitsIssued.toString());
  const navPerUnit = parseUnits(pool.navPerUnit.toString());

  if (units !== 0n || navPerUnit !== UNIT_SCALE) {
    throw new AppError("The initial pool unit configuration is invalid.", 409);
  }

  if (pool.lastValuationAt || Number(pool.valuationVersion || 0) !== 0) {
    throw new AppError(
      "The initial pool valuation state is inconsistent.",
      409,
    );
  }

  const existingSnapshot = await PerformanceSnapshot.findOne({
    pool: pool._id,
  }).session(session);

  if (existingSnapshot) {
    throw new AppError(
      "An initial pool snapshot already exists. Reconciliation is required.",
      409,
    );
  }
};

/* =========================================
   EXISTING POOL VALUATION VALIDATION

   Maximum valuation age: 24 hours.

   The snapshot is the approved pricing
   reference. Its version and NAV per unit
   must match the current pool.
========================================= */

const validateCurrentValuation = async (pool, session, now) => {
  const lastValuationAt = pool.lastValuationAt;
  const valuationVersion = Number(pool.valuationVersion || 0);

  if (
    !lastValuationAt ||
    !Number.isFinite(new Date(lastValuationAt).getTime()) ||
    valuationVersion < 1
  ) {
    throw new AppError(
      "The strategy pool has not received an approved valuation.",
      409,
    );
  }

  const valuationTime = new Date(lastValuationAt).getTime();
  const valuationAge = now.getTime() - valuationTime;

  if (valuationAge < 0 || valuationAge > MAX_VALUATION_AGE_MS) {
    throw new AppError(
      "The strategy pool valuation is older than 24 hours. A new valuation is required before subscribing.",
      409,
    );
  }

  const snapshot = await PerformanceSnapshot.findOne({
    pool: pool._id,
    strategy: pool.strategy,
    valuationVersion,
  })
    .sort({ snapshotDate: -1 })
    .session(session);

  if (!snapshot) {
    throw new AppError(
      "The latest approved valuation snapshot could not be found.",
      409,
    );
  }

  const snapshotTime = new Date(snapshot.snapshotDate).getTime();

  if (snapshotTime !== valuationTime) {
    throw new AppError(
      "The valuation snapshot does not match the pool's latest valuation timestamp. Reconciliation is required.",
      409,
    );
  }

  if (
    !Number.isFinite(snapshotTime) ||
    snapshotTime > now.getTime() ||
    now.getTime() - snapshotTime > MAX_VALUATION_AGE_MS
  ) {
    throw new AppError(
      "The latest valuation snapshot is stale or has an invalid date.",
      409,
    );
  }

  const poolNAVPerUnit = parseUnits(pool.navPerUnit.toString());

  const snapshotNAVPerUnit = parseUnits(snapshot.navPerUnit.toString());

  if (poolNAVPerUnit <= 0n || snapshotNAVPerUnit !== poolNAVPerUnit) {
    throw new AppError(
      "The pool NAV per unit does not match its approved valuation snapshot.",
      409,
    );
  }

  const totalUnits = parseUnits(pool.totalUnitsIssued.toString());

  if (totalUnits <= 0n) {
    throw new AppError("The strategy pool has invalid issued units.", 409);
  }

  validatePoolAccounting(pool);

  return {
    subscriptionNAV: poolNAVPerUnit,
    snapshot,
  };
};

/* =========================================
   SUBSCRIBE TO STRATEGY

   POST /api/v1/investors/investments

   Wallet, investment, pool and transaction
   records are committed atomically.
========================================= */

exports.subscribeToStrategy = catchAsync(async (req, res, next) => {
  const investorId = req.user?._id;
  const { strategyId, amount } = req.body;

  if (!investorId) {
    return next(new AppError("Authentication required.", 401));
  }

  if (!mongoose.Types.ObjectId.isValid(strategyId)) {
    return next(new AppError("Invalid strategy ID.", 400));
  }

  let investmentAmount;

  try {
    investmentAmount = parseCents(amount);
  } catch (error) {
    return next(error);
  }

  if (investmentAmount <= 0n) {
    return next(
      new AppError("Investment amount must be greater than zero.", 400),
    );
  }

  const session = await mongoose.startSession();

  let result;

  try {
    await session.withTransaction(async () => {
      const now = new Date();

      /* =================================
           1. VERIFY ACTIVE STRATEGY
        ================================= */

      const strategy = await Strategy.findOne({
        _id: strategyId,
        status: "active",
      }).session(session);

      if (!strategy) {
        throw new AppError("This investment strategy is unavailable.", 404);
      }

      if (strategy.currency !== "USD") {
        throw new AppError("Unsupported investment currency.", 400);
      }

      /* =================================
           2. VALIDATE INVESTMENT LIMITS
        ================================= */

      const minimumInvestment = parseCents(
        strategy.minimumInvestment.toString(),
      );

      if (investmentAmount < minimumInvestment) {
        throw new AppError(
          `Minimum investment is $${formatCents(minimumInvestment)}.`,
          400,
        );
      }

      if (strategy.maximumInvestment != null) {
        const maximumInvestment = parseCents(
          strategy.maximumInvestment.toString(),
        );

        if (investmentAmount > maximumInvestment) {
          throw new AppError(
            `Maximum investment is $${formatCents(maximumInvestment)}.`,
            400,
          );
        }
      }

      /* =================================
           3. VERIFY INVESTOR WALLET
        ================================= */

      const wallet = await Wallet.findOne({
        investor: investorId,
        currency: "USD",
      }).session(session);

      if (!wallet) {
        throw new AppError("Investor wallet not found.", 404);
      }

      if (wallet.status !== "active") {
        throw new AppError("Your wallet is currently frozen.", 403);
      }

      const walletBalance = parseCents(wallet.balance.toString());

      const reservedBalance = parseCents(wallet.reservedBalance.toString());

      const availableBalance = walletBalance - reservedBalance;

      if (reservedBalance < 0n || availableBalance < investmentAmount) {
        throw new AppError("Insufficient available wallet balance.", 400);
      }

      /* =================================
           4. FIND OPEN STRATEGY POOL
        ================================= */

      const pool = await StrategyPool.findOne({
        strategy: strategy._id,
        status: "open",
        currency: "USD",
      }).session(session);

      if (!pool) {
        throw new AppError(
          "The strategy pool is not currently accepting subscriptions.",
          409,
        );
      }

      /* =================================
           5. DETERMINE SUBSCRIPTION NAV
        ================================= */

      const existingUnits = parseUnits(pool.totalUnitsIssued.toString());

      const existingNAV = parseCents(pool.netAssetValue.toString());

      const isInitialPool =
        existingUnits === 0n &&
        existingNAV === 0n &&
        !pool.lastValuationAt &&
        Number(pool.valuationVersion || 0) === 0;

      let subscriptionNAV;

      if (isInitialPool) {
        await validateInitialPool(pool, session);

        // Initial NAV per unit is exactly $1.
        subscriptionNAV = UNIT_SCALE;
      } else {
        const valuation = await validateCurrentValuation(pool, session, now);

        subscriptionNAV = valuation.subscriptionNAV;
      }

      /* =================================
           6. CALCULATE UNITS

           Investment amount is in cents.
           NAV is scaled to 8 decimals.
           Units are stored at 8 decimals.

           Example:
           $100 at $1 NAV = 100 units.
        ================================= */

      const allocatedUnits =
        (investmentAmount * UNIT_ALLOCATION_NUMERATOR) / subscriptionNAV;

      if (allocatedUnits <= 0n) {
        throw new AppError(
          "Investment amount is too small to allocate units.",
          400,
        );
      }

      const newTotalUnits = existingUnits + allocatedUnits;

      const newPoolCash =
        parseCents(pool.cashBalance.toString()) + investmentAmount;

      const newPoolNAV = existingNAV + investmentAmount;

      const newTotalSubscriptions =
        parseCents(pool.totalSubscriptions.toString()) + investmentAmount;

      const newWalletBalance = walletBalance - investmentAmount;

      /* =================================
           7. GUARD STRATEGY STATUS

           This conditional write ensures
           the strategy remains active.
        ================================= */

      const strategyGuard = await Strategy.updateOne(
        {
          _id: strategy._id,
          status: "active",
        },
        {
          $inc: { __v: 1 },
        },
        { session },
      );

      if (strategyGuard.matchedCount !== 1) {
        throw new AppError(
          "The strategy is no longer accepting subscriptions.",
          409,
        );
      }

      /* =================================
           8. CONDITIONALLY DEBIT WALLET

           Match the exact balance values
           read earlier to prevent concurrent
           spending or lost updates.
        ================================= */

      const walletUpdate = await Wallet.updateOne(
        {
          _id: wallet._id,
          status: "active",
          balance: wallet.balance,
          reservedBalance: wallet.reservedBalance,
        },
        {
          $set: {
            balance: toDecimal128(formatCents(newWalletBalance)),
          },
        },
        { session },
      );

      if (walletUpdate.matchedCount !== 1) {
        throw new AppError(
          "Your wallet changed during this request. Please try again.",
          409,
        );
      }

      /* =================================
           9. CREATE INVESTMENT LOT
        ================================= */

      const lockupDays = Number(strategy.lockupPeriodDays || 0);

      if (!Number.isFinite(lockupDays) || lockupDays < 0) {
        throw new AppError(
          "The strategy lock-up configuration is invalid.",
          409,
        );
      }

      const lockupEndsAt = new Date(
        now.getTime() + lockupDays * 24 * 60 * 60 * 1000,
      );

      const investmentReference = generateReference("NC-INV");

      const investmentCode = generateReference("INV");

      const [investment] = await Investment.create(
        [
          {
            investmentCode,
            reference: investmentReference,

            investor: investorId,
            strategy: strategy._id,
            pool: pool._id,

            currency: "USD",

            investedAmount: toDecimal128(formatCents(investmentAmount)),

            subscriptionNavPerUnit: toDecimal128(formatUnits(subscriptionNAV)),

            unitsAllocated: toDecimal128(formatUnits(allocatedUnits)),

            unitsRedeemed: toDecimal128("0.00000000"),

            unitsRemaining: toDecimal128(formatUnits(allocatedUnits)),

            status: "active",

            investedAt: now,
            lockupEndsAt,
            redemptionAvailableAt: lockupEndsAt,

            highWaterMarkPerUnit: toDecimal128(formatUnits(subscriptionNAV)),

            createdBy: investorId,
          },
        ],
        { session },
      );

      /* =================================
           10. CONDITIONALLY UPDATE POOL
        ================================= */

      const poolUpdateFilter = {
        _id: pool._id,
        status: "open",
        currency: "USD",
        cashBalance: pool.cashBalance,
        netAssetValue: pool.netAssetValue,
        totalUnitsIssued: pool.totalUnitsIssued,
        navPerUnit: pool.navPerUnit,
        valuationVersion: pool.valuationVersion,
      };

      if (pool.lastValuationAt) {
        poolUpdateFilter.lastValuationAt = pool.lastValuationAt;
      } else {
        poolUpdateFilter.lastValuationAt = null;
      }

      const poolUpdateFields = {
        cashBalance: toDecimal128(formatCents(newPoolCash)),

        netAssetValue: toDecimal128(formatCents(newPoolNAV)),

        totalSubscriptions: toDecimal128(formatCents(newTotalSubscriptions)),

        totalUnitsIssued: toDecimal128(formatUnits(newTotalUnits)),
      };

      // The first subscription establishes the
      // pool's initial $1 valuation reference.
      if (isInitialPool) {
        poolUpdateFields.lastValuationAt = now;
        poolUpdateFields.valuationVersion = 1;
      }

      const poolUpdate = await StrategyPool.updateOne(
        poolUpdateFilter,
        {
          $set: poolUpdateFields,
        },
        { session },
      );

      if (poolUpdate.matchedCount !== 1) {
        throw new AppError(
          "The strategy pool changed during this request. Please try again.",
          409,
        );
      }

      /* =================================
           11. CREATE INITIAL SNAPSHOT

           Only for a genuinely new pool.
           Later subscriptions use the latest
           approved valuation snapshot.
        ================================= */

      if (isInitialPool) {
        await PerformanceSnapshot.create(
          [
            {
              snapshotCode: generateReference("SNAP"),

              strategy: strategy._id,
              pool: pool._id,

              currency: "USD",

              snapshotDate: now,
              snapshotType: "initial",

              cashBalance: toDecimal128(formatCents(newPoolCash)),

              openPositionsMarketValue: toDecimal128("0.00"),

              otherAssets: toDecimal128("0.00"),
              liabilities: toDecimal128("0.00"),

              accruedManagementFees: toDecimal128("0.00"),

              accruedPerformanceFees: toDecimal128("0.00"),

              netAssetValue: toDecimal128(formatCents(newPoolNAV)),

              totalUnitsIssued: toDecimal128(formatUnits(newTotalUnits)),

              navPerUnit: toDecimal128(formatUnits(subscriptionNAV)),

              realizedProfitLoss: toDecimal128("0.00"),

              unrealizedProfitLoss: toDecimal128("0.00"),

              valuationVersion: 1,

              notes:
                "Initial pool valuation established during the first subscription.",
            },
          ],
          { session },
        );
      }

      /* =================================
           12. CREATE WALLET TRANSACTION
        ================================= */

      const walletReference = generateReference("NC-TXN");

      const [walletTransaction] = await WalletTransaction.create(
        [
          {
            investor: investorId,
            wallet: wallet._id,

            type: "investment",

            amount: toDecimal128(formatCents(investmentAmount)),

            currency: "USD",
            direction: "debit",
            status: "completed",

            reference: walletReference,

            description: `Investment subscription for ${strategy.name}`,

            balanceBefore: toDecimal128(formatCents(walletBalance)),

            balanceAfter: toDecimal128(formatCents(newWalletBalance)),

            completedBy: investorId,
            completedAt: now,

            metadata: {
              investmentId: investment._id,
              strategyId: strategy._id,
              poolId: pool._id,
              investmentReference,
            },
          },
        ],
        { session },
      );

      /* =================================
           13. CREATE POOL TRANSACTION
        ================================= */

      const poolTransactionReference = generateReference("NC-POOL");

      const [poolTransaction] = await PoolTransaction.create(
        [
          {
            transactionCode: generateReference("POOL-TXN"),

            reference: poolTransactionReference,

            pool: pool._id,
            strategy: strategy._id,

            investor: investorId,
            investment: investment._id,

            currency: "USD",

            transactionType: "subscription",
            direction: "credit",

            amount: toDecimal128(formatCents(investmentAmount)),

            balanceBefore: toDecimal128(
              formatCents(newPoolCash - investmentAmount),
            ),

            balanceAfter: toDecimal128(formatCents(newPoolCash)),

            description: `Investor subscription into ${strategy.name}`,

            status: "posted",
            transactionDate: now,
            postedAt: now,
            postedBy: investorId,

            createdBy: investorId,
          },
        ],
        { session },
      );

      /* =================================
           14. PREPARE RESPONSE
        ================================= */

      result = {
        investment: {
          id: investment._id,
          investmentCode: investment.investmentCode,
          reference: investment.reference,
          status: investment.status,

          investedAmount: investment.investedAmount.toString(),

          subscriptionNavPerUnit: investment.subscriptionNavPerUnit.toString(),

          unitsAllocated: investment.unitsAllocated.toString(),

          unitsRemaining: investment.unitsRemaining.toString(),

          lockupEndsAt: investment.lockupEndsAt,

          redemptionAvailableAt: investment.redemptionAvailableAt,
        },

        wallet: {
          balance: formatCents(newWalletBalance),

          reservedBalance: formatCents(reservedBalance),

          availableBalance: formatCents(newWalletBalance - reservedBalance),
        },

        pool: {
          id: pool._id,

          cashBalance: formatCents(newPoolCash),

          netAssetValue: formatCents(newPoolNAV),

          totalUnitsIssued: formatUnits(newTotalUnits),

          navPerUnit: formatUnits(subscriptionNAV),

          valuationVersion: isInitialPool ? 1 : Number(pool.valuationVersion),
        },

        transactions: {
          walletTransactionId: walletTransaction._id,

          poolTransactionId: poolTransaction._id,
        },
      };
    });
  } finally {
    await session.endSession();
  }

  res.status(201).json({
    status: "success",
    message: "Investment subscription completed successfully.",
    data: result,
  });
});
