const mongoose = require("mongoose");

const Strategy = require("../models/StrategyModel");
const StrategyPool = require("../models/StrategyPoolModel");
const Position = require("../models/PositionModel");
const PerformanceSnapshot = require("../models/PerformanceSnapshotModel");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");
const logAdminActivity = require("../utils/adminActivityLogger");

/* =====================================================
   MONEY HELPERS
   All money calculations use integer cents.
===================================================== */

const parseCents = (value, fieldName) => {
  if (value === null || value === undefined) {
    throw new AppError(`${fieldName} is required.`, 400);
  }

  const amount = String(value).trim();

  if (!/^\d+(\.\d{1,2})?$/.test(amount)) {
    throw new AppError(
      `${fieldName} must be a valid non-negative USD amount with at most two decimal places.`,
      400,
    );
  }

  const [whole, fraction = ""] = amount.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
};

const parseSignedCents = (value, fieldName) => {
  if (value === null || value === undefined) {
    throw new AppError(`${fieldName} is required.`, 400);
  }

  const amount = String(value).trim();

  if (!/^-?\d+(\.\d{1,2})?$/.test(amount)) {
    throw new AppError(
      `${fieldName} must be a valid USD amount with at most two decimal places.`,
      400,
    );
  }

  const negative = amount.startsWith("-");
  const unsigned = negative ? amount.slice(1) : amount;
  const [whole, fraction = ""] = unsigned.split(".");

  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));

  return negative ? -cents : cents;
};

const formatCents = (value) => {
  const negative = value < 0n;
  const absolute = negative ? -value : value;

  const whole = absolute / 100n;
  const fraction = String(absolute % 100n).padStart(2, "0");

  return `${negative ? "-" : ""}${whole}.${fraction}`;
};

const toDecimal128 = (value) => mongoose.Types.Decimal128.fromString(value);

const decimalToString = (value) => value?.toString() || "0.00";

const parseUnits = (value, fieldName) => {
  const amount = String(value);

  if (!/^\d+(\.\d{1,8})?$/.test(amount)) {
    throw new AppError(
      `${fieldName} must be a valid non-negative decimal with at most eight decimal places.`,
      400,
    );
  }

  const [whole, fraction = ""] = amount.split(".");

  return BigInt(whole) * 100000000n + BigInt(fraction.padEnd(8, "0"));
};

const formatUnits = (value) => {
  const whole = value / 100000000n;
  const fraction = String(value % 100000000n).padStart(8, "0");

  return `${whole}.${fraction}`;
};

/* =====================================================
   VALIDATION
===================================================== */

const validateObjectId = (id, fieldName) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(`${fieldName} is invalid.`, 400);
  }
};

const getRequiredMoney = (body, fieldName) => {
  if (!Object.prototype.hasOwnProperty.call(body, fieldName)) {
    throw new AppError(`${fieldName} is required.`, 400);
  }

  return parseCents(body[fieldName], fieldName);
};

const getOptionalMoney = (body, fieldName, currentValue) => {
  if (!Object.prototype.hasOwnProperty.call(body, fieldName)) {
    return parseCents(currentValue, fieldName);
  }

  return parseCents(body[fieldName], fieldName);
};

/* =====================================================
   RECORD POOL VALUATION

   Admin endpoint:
   PATCH /api/v1/admin/strategies/pools/:poolId/valuation

   Cash balance is preserved. It must be changed through
   properly recorded pool transactions.

   Open position market value is derived from Position
   records, not accepted as an arbitrary client total.
===================================================== */

exports.recordPoolValuation = catchAsync(async (req, res, next) => {
  const { poolId } = req.params;

  validateObjectId(poolId, "Pool ID");

  const session = await mongoose.startSession();

  let result;

  try {
    await session.withTransaction(async () => {
      const now = new Date();

      const pool = await StrategyPool.findById(poolId).session(session);

      if (!pool) {
        throw new AppError("Strategy pool not found.", 404);
      }

      if (!["open", "paused"].includes(pool.status)) {
        throw new AppError(
          "Only open or paused strategy pools can be valued.",
          400,
        );
      }

      const strategy = await Strategy.findById(pool.strategy).session(session);

      if (!strategy) {
        throw new AppError(
          "The strategy linked to this pool was not found.",
          404,
        );
      }

      if (pool.currency !== "USD") {
        throw new AppError("Only USD pools are supported.", 400);
      }

      const totalUnits = parseUnits(
        decimalToString(pool.totalUnitsIssued),
        "Total units issued",
      );

      if (totalUnits <= 0n) {
        throw new AppError(
          "This pool has no issued investor units and cannot be revalued.",
          400,
        );
      }

      const currentVersion = Number(pool.valuationVersion || 0);

      if (!Number.isSafeInteger(currentVersion) || currentVersion < 1) {
        throw new AppError(
          "The pool has no valid initial valuation. Reconciliation is required.",
          409,
        );
      }

      // A null lastValuationAt is permitted here.
      // Trade posting and reversal invalidate the previous valuation.
      // This endpoint creates the fresh valuation that restores
      // subscription eligibility.

      /* =============================================
         VALIDATE EXISTING ACCOUNTING
      ============================================= */

      const oldCash = parseCents(
        decimalToString(pool.cashBalance),
        "Current cash balance",
      );

      const oldPositionValue = parseCents(
        decimalToString(pool.openPositionsMarketValue),
        "Current positions value",
      );

      const oldOtherAssets = parseCents(
        decimalToString(pool.otherAssets),
        "Current other assets",
      );

      const oldLiabilities = parseCents(
        decimalToString(pool.liabilities),
        "Current liabilities",
      );

      const oldManagementFees = parseCents(
        decimalToString(pool.accruedManagementFees),
        "Current management fees",
      );

      const oldPerformanceFees = parseCents(
        decimalToString(pool.accruedPerformanceFees),
        "Current performance fees",
      );

      const oldNAV =
        oldCash +
        oldPositionValue +
        oldOtherAssets -
        oldLiabilities -
        oldManagementFees -
        oldPerformanceFees;

      const recordedNAV = parseCents(
        decimalToString(pool.netAssetValue),
        "Recorded NAV",
      );

      if (oldNAV !== recordedNAV) {
        throw new AppError(
          "Existing pool accounting does not reconcile with its recorded NAV. Resolve the discrepancy before recording another valuation.",
          409,
        );
      }

      /* =============================================
         GET CURRENT OPEN POSITION VALUE

         Position records are the source of truth
         for open position market values.
      ============================================= */

      const positions = await Position.find({
        pool: pool._id,
        status: "open",
      }).session(session);

      let positionsValue = 0n;
      let positionsUnrealizedProfitLoss = 0n;

      for (const position of positions) {
        if (position.currency !== pool.currency) {
          throw new AppError(
            "An open position has a different currency from its pool.",
            409,
          );
        }

        const quantity = parseUnits(
          decimalToString(position.quantity),
          `Quantity for ${position.symbol}`,
        );

        if (quantity <= 0n) {
          throw new AppError(
            `Position ${position.symbol} has an invalid quantity.`,
            409,
          );
        }

        const marketValue = parseCents(
          decimalToString(position.marketValue),
          `Market value for ${position.symbol}`,
        );

        positionsValue += marketValue;

        positionsUnrealizedProfitLoss += parseSignedCents(
          decimalToString(position.unrealizedProfitLoss),
          `Unrealized profit/loss for ${position.symbol}`,
        );
      }

      /* =============================================
         READ ADMIN VALUATION INPUTS
      ============================================= */

      const otherAssets = getOptionalMoney(
        req.body,
        "otherAssets",
        pool.otherAssets,
      );

      const liabilities = getOptionalMoney(
        req.body,
        "liabilities",
        pool.liabilities,
      );

      const accruedManagementFees = getOptionalMoney(
        req.body,
        "accruedManagementFees",
        pool.accruedManagementFees,
      );

      const accruedPerformanceFees = getOptionalMoney(
        req.body,
        "accruedPerformanceFees",
        pool.accruedPerformanceFees,
      );

      const realizedProfitLoss = Object.prototype.hasOwnProperty.call(
        req.body,
        "realizedProfitLoss",
      )
        ? parseSignedCents(req.body.realizedProfitLoss, "Realized profit/loss")
        : parseSignedCents(
            decimalToString(pool.realizedProfitLoss),
            "Existing realized profit/loss",
          );

      const unrealizedProfitLoss = positionsUnrealizedProfitLoss;

      /* =============================================
         CALCULATE NAV
      ============================================= */

      const newNAV =
        oldCash +
        positionsValue +
        otherAssets -
        liabilities -
        accruedManagementFees -
        accruedPerformanceFees;

      if (newNAV <= 0n) {
        throw new AppError(
          "The calculated net asset value must be greater than zero.",
          400,
        );
      }

      /*
        NAV per unit is stored at eight decimal places.

        newNAV is cents.
        totalUnits is scaled by 10^8.

        NAV-per-unit scaled by 10^8:
        (NAV cents * 10^8) / total units scaled.
      */

      const navPerUnitScaled =
        (newNAV * 100000000000000n + totalUnits / 2n) / totalUnits;

      if (navPerUnitScaled <= 0n) {
        throw new AppError(
          "The calculated NAV per unit is too small to represent.",
          400,
        );
      }

      const newNavPerUnit = formatUnits(navPerUnitScaled);

      const newVersion = currentVersion + 1;

      if (!Number.isSafeInteger(newVersion)) {
        throw new AppError(
          "The valuation version limit has been reached.",
          409,
        );
      }

      const notes =
        typeof req.body.notes === "string" ? req.body.notes.trim() : "";

      if (notes.length > 1000) {
        throw new AppError(
          "Valuation notes cannot exceed 1000 characters.",
          400,
        );
      }

      /* =============================================
         UPDATE POOL

         Conditional update prevents overwriting a
         concurrent subscription or valuation.
      ============================================= */

      const updated = await StrategyPool.findOneAndUpdate(
        {
          _id: pool._id,
          status: pool.status,
          valuationVersion: currentVersion,
          lastValuationAt: pool.lastValuationAt,
          cashBalance: pool.cashBalance,
          netAssetValue: pool.netAssetValue,
          totalUnitsIssued: pool.totalUnitsIssued,
          navPerUnit: pool.navPerUnit,
        },
        {
          $set: {
            openPositionsMarketValue: toDecimal128(formatCents(positionsValue)),
            otherAssets: toDecimal128(formatCents(otherAssets)),
            liabilities: toDecimal128(formatCents(liabilities)),
            accruedManagementFees: toDecimal128(
              formatCents(accruedManagementFees),
            ),
            accruedPerformanceFees: toDecimal128(
              formatCents(accruedPerformanceFees),
            ),
            realizedProfitLoss: toDecimal128(formatCents(realizedProfitLoss)),
            unrealizedProfitLoss: toDecimal128(
              formatCents(unrealizedProfitLoss),
            ),
            netAssetValue: toDecimal128(formatCents(newNAV)),
            navPerUnit: toDecimal128(newNavPerUnit),
            lastValuationAt: now,
            valuationVersion: newVersion,
            updatedBy: req.user._id,
          },
        },
        {
          new: true,
          runValidators: true,
          session,
        },
      );

      if (!updated) {
        throw new AppError(
          "The pool changed during valuation. Refresh and try again.",
          409,
        );
      }

      /* =============================================
         CREATE PERFORMANCE SNAPSHOT
      ============================================= */

      const previousSnapshot = await PerformanceSnapshot.findOne({
        pool: pool._id,
        strategy: strategy._id,
      })
        .sort({ snapshotDate: -1 })
        .session(session);

      const previousNavPerUnit = parseUnits(
        decimalToString(pool.navPerUnit),
        "Previous NAV per unit",
      );

      let dailyReturnPercentage = 0;

      if (previousNavPerUnit > 0n) {
        dailyReturnPercentage =
          (Number(navPerUnitScaled - previousNavPerUnit) /
            Number(previousNavPerUnit)) *
          100;
      }

      const previousCumulativeReturn = Number(
        previousSnapshot?.cumulativeReturnPercentage || 0,
      );

      const cumulativeReturnPercentage =
        (1 + previousCumulativeReturn / 100) *
          (1 + dailyReturnPercentage / 100) *
          100 -
        100;

      const snapshotData = {
        snapshotCode: `NC-SNAP-${Date.now()}-${cryptoRandomSuffix()}`,
        strategy: strategy._id,
        pool: pool._id,
        currency: pool.currency,
        snapshotDate: now,
        snapshotType: "manual",
        cashBalance: toDecimal128(formatCents(oldCash)),
        openPositionsMarketValue: toDecimal128(formatCents(positionsValue)),
        otherAssets: toDecimal128(formatCents(otherAssets)),
        liabilities: toDecimal128(formatCents(liabilities)),
        accruedManagementFees: toDecimal128(formatCents(accruedManagementFees)),
        accruedPerformanceFees: toDecimal128(
          formatCents(accruedPerformanceFees),
        ),
        netAssetValue: toDecimal128(formatCents(newNAV)),
        totalUnitsIssued: toDecimal128(formatUnits(totalUnits)),
        navPerUnit: toDecimal128(newNavPerUnit),
        realizedProfitLoss: toDecimal128(formatCents(realizedProfitLoss)),
        unrealizedProfitLoss: toDecimal128(formatCents(unrealizedProfitLoss)),
        previousNavPerUnit: toDecimal128(formatUnits(previousNavPerUnit)),
        dailyReturnPercentage,
        cumulativeReturnPercentage,
        valuationVersion: newVersion,
        recordedBy: req.user._id,
        notes,
      };

      const [snapshot] = await PerformanceSnapshot.create([snapshotData], {
        session,
      });

      /* =============================================
         ADMIN AUDIT LOG
      ============================================= */

      await logAdminActivity({
        req,
        action: "record_pool_valuation",
        resourceType: "strategy_pool",
        resourceId: pool._id,
        description: `Recorded valuation for ${strategy.name}. New NAV: $${formatCents(newNAV)}.`,
        changes: [
          {
            field: "openPositionsMarketValue",
            oldValue: formatCents(oldPositionValue),
            newValue: formatCents(positionsValue),
          },
          {
            field: "netAssetValue",
            oldValue: formatCents(oldNAV),
            newValue: formatCents(newNAV),
          },
          {
            field: "navPerUnit",
            oldValue: decimalToString(pool.navPerUnit),
            newValue: newNavPerUnit,
          },
          {
            field: "valuationVersion",
            oldValue: currentVersion,
            newValue: newVersion,
          },
        ],
        session,
      });

      result = {
        pool: updated,
        snapshot,
      };
    });

    res.status(200).json({
      status: "success",
      message: "Strategy pool valuation recorded successfully.",
      data: {
        pool: {
          id: result.pool._id,
          poolCode: result.pool.poolCode,
          strategy: result.pool.strategy,
          currency: result.pool.currency,
          cashBalance: decimalToString(result.pool.cashBalance),
          openPositionsMarketValue: decimalToString(
            result.pool.openPositionsMarketValue,
          ),
          otherAssets: decimalToString(result.pool.otherAssets),
          liabilities: decimalToString(result.pool.liabilities),
          accruedManagementFees: decimalToString(
            result.pool.accruedManagementFees,
          ),
          accruedPerformanceFees: decimalToString(
            result.pool.accruedPerformanceFees,
          ),
          netAssetValue: decimalToString(result.pool.netAssetValue),
          totalUnitsIssued: decimalToString(result.pool.totalUnitsIssued),
          navPerUnit: decimalToString(result.pool.navPerUnit),
          valuationVersion: result.pool.valuationVersion,
          lastValuationAt: result.pool.lastValuationAt,
        },
        snapshot: {
          id: result.snapshot._id,
          snapshotCode: result.snapshot.snapshotCode,
          snapshotDate: result.snapshot.snapshotDate,
          snapshotType: result.snapshot.snapshotType,
          netAssetValue: decimalToString(result.snapshot.netAssetValue),
          navPerUnit: decimalToString(result.snapshot.navPerUnit),
          valuationVersion: result.snapshot.valuationVersion,
        },
      },
    });
  } finally {
    await session.endSession();
  }
});

/* =====================================================
   SNAPSHOT CODE HELPER
===================================================== */

const cryptoRandomSuffix = () =>
  require("crypto").randomBytes(4).toString("hex").toUpperCase();
