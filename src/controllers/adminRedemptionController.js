const mongoose = require("mongoose");
const crypto = require("crypto");

const Redemption = require("../models/RedemptionModel");
const Investment = require("../models/InvestmentModel");
const StrategyPool = require("../models/StrategyPoolModel");
const PerformanceSnapshot = require("../models/PerformanceSnapshotModel");
const Wallet = require("../models/WalletModel");
const WalletTransaction = require("../models/WalletTransactionModel");
const PoolTransaction = require("../models/PoolTransactionModel");
const Fee = require("../models/FeeModel");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");
const logAdminActivity = require("../utils/adminActivityLogger");

/* =====================================================
   CONSTANTS
===================================================== */

const UNIT_SCALE = 100000000n;
const MONEY_SCALE = 100n;
const NAV_DENOMINATOR = 100000000000000n;
const MAX_VALUATION_AGE_MS = 24 * 60 * 60 * 1000;

const ACTIVE_REDEMPTION_STATUSES = [
  "pending",
  "under_review",
  "approved",
  "processing",
];

/* =====================================================
   DECIMAL HELPERS
===================================================== */

const decimalToString = (value) => {
  if (value === undefined || value === null) return "0";
  return value.toString();
};

const parseScaled = (value, scale, decimalPlaces, fieldName) => {
  const text = decimalToString(value).trim();

  const expression = new RegExp(`^\\d+(\\.\\d{1,${decimalPlaces}})?$`);

  if (!expression.test(text)) {
    throw new AppError(`${fieldName} is invalid.`, 409);
  }

  const [whole, fraction = ""] = text.split(".");

  return BigInt(whole) * scale + BigInt(fraction.padEnd(decimalPlaces, "0"));
};

const parseUnits = (value, fieldName = "Units") =>
  parseScaled(value, UNIT_SCALE, 8, fieldName);

const parseNav = (value, fieldName = "NAV per unit") =>
  parseScaled(value, UNIT_SCALE, 8, fieldName);

const parseMoney = (value, fieldName = "Amount") => {
  const text = decimalToString(value).trim();

  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    throw new AppError(
      `${fieldName} must be a valid non-negative amount with up to 2 decimal places.`,
      400,
    );
  }

  const [whole, fraction = ""] = text.split(".");

  return BigInt(whole) * MONEY_SCALE + BigInt(fraction.padEnd(2, "0"));
};

const formatUnits = (units) => {
  const whole = units / UNIT_SCALE;
  const fraction = (units % UNIT_SCALE).toString().padStart(8, "0");

  return `${whole}.${fraction}`;
};

const formatCents = (cents) => {
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;

  return `${negative ? "-" : ""}${absolute / 100n}.${(absolute % 100n)
    .toString()
    .padStart(2, "0")}`;
};

const toDecimal128 = (value) => mongoose.Types.Decimal128.fromString(value);

const generateReference = (prefix) =>
  `${prefix}-${Date.now()}-${crypto
    .randomBytes(4)
    .toString("hex")
    .toUpperCase()}`;

const getAdminId = (req) => req.user._id;

/* =====================================================
   LOAD AND VALIDATE CURRENT POOL NAV
===================================================== */

const getCurrentPoolValuation = async (pool, session) => {
  if (!pool.lastValuationAt) {
    throw new AppError(
      "The strategy pool requires a fresh NAV valuation before this redemption can be approved.",
      409,
    );
  }

  const valuationTime = new Date(pool.lastValuationAt).getTime();

  if (
    !Number.isFinite(valuationTime) ||
    Date.now() - valuationTime > MAX_VALUATION_AGE_MS ||
    valuationTime > Date.now()
  ) {
    throw new AppError(
      "The latest pool valuation is stale or invalid. Record a fresh NAV valuation first.",
      409,
    );
  }

  const snapshot = await PerformanceSnapshot.findOne({
    pool: pool._id,
    valuationVersion: pool.valuationVersion,
  })
    .sort({ snapshotDate: -1 })
    .session(session);

  if (!snapshot) {
    throw new AppError(
      "A matching performance snapshot could not be found for the current pool valuation.",
      409,
    );
  }

  if (parseNav(snapshot.navPerUnit) !== parseNav(pool.navPerUnit)) {
    throw new AppError(
      "The pool NAV per unit does not match its latest performance snapshot.",
      409,
    );
  }

  return snapshot;
};

/* =====================================================
   GET ALL REDEMPTIONS
===================================================== */

exports.getAllRedemptions = catchAsync(async (req, res, next) => {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);

  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);

  const filter = {};

  const allowedStatuses = [
    "pending",
    "under_review",
    "approved",
    "processing",
    "completed",
    "rejected",
    "cancelled",
    "failed",
  ];

  if (req.query.status) {
    if (!allowedStatuses.includes(req.query.status)) {
      return next(new AppError("Invalid redemption status.", 400));
    }

    filter.status = req.query.status;
  }

  if (req.query.strategyId) {
    if (!mongoose.Types.ObjectId.isValid(req.query.strategyId)) {
      return next(new AppError("Invalid strategy ID.", 400));
    }

    filter.strategy = req.query.strategyId;
  }

  if (req.query.investorId) {
    if (!mongoose.Types.ObjectId.isValid(req.query.investorId)) {
      return next(new AppError("Invalid investor ID.", 400));
    }

    filter.investor = req.query.investorId;
  }

  const [redemptions, total] = await Promise.all([
    Redemption.find(filter)
      .populate("investor", "firstName lastName email")
      .populate("strategy", "name strategyCode")
      .populate("investment", "investmentCode")
      .sort({ requestedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),

    Redemption.countDocuments(filter),
  ]);

  res.status(200).json({
    status: "success",
    results: redemptions.length,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
    data: {
      redemptions,
    },
  });
});

/* =====================================================
   GET SINGLE REDEMPTION
===================================================== */

exports.getRedemption = catchAsync(async (req, res, next) => {
  const { redemptionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(redemptionId)) {
    return next(new AppError("Invalid redemption ID.", 400));
  }

  const redemption = await Redemption.findById(redemptionId)
    .populate("investor", "firstName lastName email")
    .populate("strategy", "name strategyCode")
    .populate("investment")
    .populate("pool")
    .populate("reviewedBy", "firstName lastName email")
    .populate("approvedBy", "firstName lastName email")
    .populate("processedBy", "firstName lastName email");

  if (!redemption) {
    return next(new AppError("Redemption request not found.", 404));
  }

  res.status(200).json({
    status: "success",
    data: {
      redemption,
    },
  });
});

/* =====================================================
   REVIEW REDEMPTION
===================================================== */

exports.reviewRedemption = catchAsync(async (req, res, next) => {
  const { redemptionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(redemptionId)) {
    return next(new AppError("Invalid redemption ID.", 400));
  }

  const session = await mongoose.startSession();

  let updatedRedemption;

  try {
    await session.withTransaction(async () => {
      const redemption =
        await Redemption.findById(redemptionId).session(session);

      if (!redemption) {
        throw new AppError("Redemption request not found.", 404);
      }

      if (redemption.status !== "pending") {
        throw new AppError(
          "Only pending redemption requests can be moved into review.",
          409,
        );
      }

      redemption.status = "under_review";
      redemption.reviewedAt = new Date();
      redemption.reviewedBy = getAdminId(req);

      if (req.body.adminNotes !== undefined) {
        if (
          typeof req.body.adminNotes !== "string" ||
          req.body.adminNotes.length > 2000
        ) {
          throw new AppError("Admin notes are invalid.", 400);
        }

        redemption.adminNotes = req.body.adminNotes.trim();
      }

      await redemption.save({ session });

      await logAdminActivity({
        req,
        action: "review_redemption",
        targetId: redemption.investor,
        resourceId: redemption._id,
        resourceType: "redemption",
        description: `Moved redemption ${redemption.redemptionCode} into review.`,
        changes: [
          {
            field: "status",
            oldValue: "pending",
            newValue: "under_review",
          },
        ],
        session,
      });

      updatedRedemption = redemption;
    });
  } finally {
    await session.endSession();
  }

  res.status(200).json({
    status: "success",
    message: "Redemption request moved into review.",
    data: {
      redemption: updatedRedemption,
    },
  });
});

/* =====================================================
   APPROVE REDEMPTION
===================================================== */

exports.approveRedemption = catchAsync(async (req, res, next) => {
  const { redemptionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(redemptionId)) {
    return next(new AppError("Invalid redemption ID.", 400));
  }

  const {
    managementFee = "0.00",
    performanceFee = "0.00",
    otherFees = "0.00",
    adminNotes = "",
  } = req.body;

  if (typeof adminNotes !== "string" || adminNotes.length > 2000) {
    return next(new AppError("Admin notes are invalid.", 400));
  }

  const managementFeeCents = parseMoney(managementFee, "Management fee");

  const performanceFeeCents = parseMoney(performanceFee, "Performance fee");

  const otherFeeCents = parseMoney(otherFees, "Other fees");

  const session = await mongoose.startSession();

  let updatedRedemption;

  try {
    await session.withTransaction(async () => {
      const redemption =
        await Redemption.findById(redemptionId).session(session);

      if (!redemption) {
        throw new AppError("Redemption request not found.", 404);
      }

      if (redemption.status !== "under_review") {
        throw new AppError(
          "Only redemption requests under review can be approved.",
          409,
        );
      }

      const investment = await Investment.findById(
        redemption.investment,
      ).session(session);

      if (
        !investment ||
        investment.investor.toString() !== redemption.investor.toString()
      ) {
        throw new AppError(
          "The associated investment could not be verified.",
          409,
        );
      }

      const pool = await StrategyPool.findById(redemption.pool).session(
        session,
      );

      if (!pool || pool.status !== "open") {
        throw new AppError(
          "The strategy pool must be open to approve a redemption.",
          409,
        );
      }

      const reservedUnits = parseUnits(investment.unitsReservedForRedemption);

      const requestedUnits = parseUnits(redemption.unitsRequested);

      const remainingUnits = parseUnits(investment.unitsRemaining);

      if (
        requestedUnits <= 0n ||
        reservedUnits < requestedUnits ||
        remainingUnits < requestedUnits
      ) {
        throw new AppError(
          "The investment's reserved or remaining units do not support this redemption.",
          409,
        );
      }

      const snapshot = await getCurrentPoolValuation(pool, session);

      const navPerUnit = parseNav(snapshot.navPerUnit);

      if (navPerUnit <= 0n) {
        throw new AppError(
          "The current NAV per unit must be greater than zero.",
          409,
        );
      }

      const grossAmountCents =
        (requestedUnits * navPerUnit + NAV_DENOMINATOR / 2n) / NAV_DENOMINATOR;

      const totalFeesCents =
        managementFeeCents + performanceFeeCents + otherFeeCents;

      if (totalFeesCents >= grossAmountCents) {
        throw new AppError(
          "Total redemption fees must be less than the gross redemption amount.",
          400,
        );
      }

      const netAmountCents = grossAmountCents - totalFeesCents;

      redemption.unitsApproved = toDecimal128(formatUnits(requestedUnits));

      redemption.redemptionNavPerUnit = toDecimal128(formatUnits(navPerUnit));

      redemption.grossRedemptionAmount = toDecimal128(
        formatCents(grossAmountCents),
      );

      redemption.managementFee = toDecimal128(formatCents(managementFeeCents));

      redemption.performanceFee = toDecimal128(
        formatCents(performanceFeeCents),
      );

      redemption.otherFees = toDecimal128(formatCents(otherFeeCents));

      redemption.totalFees = toDecimal128(formatCents(totalFeesCents));

      redemption.netRedemptionAmount = toDecimal128(
        formatCents(netAmountCents),
      );

      redemption.status = "approved";
      redemption.approvedAt = new Date();
      redemption.approvedBy = getAdminId(req);
      redemption.adminNotes = adminNotes.trim();

      await redemption.save({ session });

      await logAdminActivity({
        req,
        action: "approve_redemption",
        targetId: redemption.investor,
        resourceId: redemption._id,
        resourceType: "redemption",
        description: `Approved redemption ${redemption.redemptionCode} at NAV per unit ${formatUnits(navPerUnit)}.`,
        changes: [
          {
            field: "status",
            oldValue: "under_review",
            newValue: "approved",
          },
          {
            field: "grossRedemptionAmount",
            newValue: formatCents(grossAmountCents),
          },
          {
            field: "totalFees",
            newValue: formatCents(totalFeesCents),
          },
          {
            field: "netRedemptionAmount",
            newValue: formatCents(netAmountCents),
          },
        ],
        session,
      });

      updatedRedemption = redemption;
    });
  } finally {
    await session.endSession();
  }

  res.status(200).json({
    status: "success",
    message: "Redemption approved successfully.",
    data: {
      redemption: updatedRedemption,
    },
  });
});

/* =====================================================
   REJECT REDEMPTION
===================================================== */

exports.rejectRedemption = catchAsync(async (req, res, next) => {
  const { redemptionId } = req.params;
  const { rejectionReason } = req.body;

  if (!mongoose.Types.ObjectId.isValid(redemptionId)) {
    return next(new AppError("Invalid redemption ID.", 400));
  }

  if (
    typeof rejectionReason !== "string" ||
    !rejectionReason.trim() ||
    rejectionReason.length > 1000
  ) {
    return next(
      new AppError(
        "A rejection reason of up to 1,000 characters is required.",
        400,
      ),
    );
  }

  const session = await mongoose.startSession();

  let rejectedRedemption;

  try {
    await session.withTransaction(async () => {
      const redemption =
        await Redemption.findById(redemptionId).session(session);

      if (!redemption) {
        throw new AppError("Redemption request not found.", 404);
      }

      if (!["pending", "under_review"].includes(redemption.status)) {
        throw new AppError(
          "Only pending or under-review redemptions can be rejected.",
          409,
        );
      }

      const investment = await Investment.findById(
        redemption.investment,
      ).session(session);

      if (!investment) {
        throw new AppError(
          "The associated investment could not be found.",
          404,
        );
      }

      const reservedUnits = parseUnits(investment.unitsReservedForRedemption);

      const requestedUnits = parseUnits(redemption.unitsRequested);

      if (reservedUnits < requestedUnits) {
        throw new AppError(
          "Redemption reservation accounting is inconsistent.",
          409,
        );
      }

      investment.unitsReservedForRedemption = toDecimal128(
        formatUnits(reservedUnits - requestedUnits),
      );

      await investment.save({ session });

      const previousStatus = redemption.status;

      redemption.status = "rejected";
      redemption.rejectedAt = new Date();
      redemption.rejectionReason = rejectionReason.trim();

      await redemption.save({ session });

      await logAdminActivity({
        req,
        action: "reject_redemption",
        targetId: redemption.investor,
        resourceId: redemption._id,
        resourceType: "redemption",
        description: `Rejected redemption ${redemption.redemptionCode}.`,
        changes: [
          {
            field: "status",
            oldValue: previousStatus,
            newValue: "rejected",
          },
          {
            field: "rejectionReason",
            newValue: rejectionReason.trim(),
          },
        ],
        session,
      });

      rejectedRedemption = redemption;
    });
  } finally {
    await session.endSession();
  }

  res.status(200).json({
    status: "success",
    message: "Redemption rejected and reserved units released.",
    data: {
      redemption: rejectedRedemption,
    },
  });
});

/* =====================================================
   MARK REDEMPTION AS PROCESSING
===================================================== */

exports.processRedemption = catchAsync(async (req, res, next) => {
  const { redemptionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(redemptionId)) {
    return next(new AppError("Invalid redemption ID.", 400));
  }

  const session = await mongoose.startSession();

  let updatedRedemption;

  try {
    await session.withTransaction(async () => {
      const redemption =
        await Redemption.findById(redemptionId).session(session);

      if (!redemption) {
        throw new AppError("Redemption request not found.", 404);
      }

      if (redemption.status !== "approved") {
        throw new AppError(
          "Only approved redemptions can be moved into processing.",
          409,
        );
      }

      redemption.status = "processing";
      redemption.processedAt = new Date();
      redemption.processedBy = getAdminId(req);

      await redemption.save({ session });

      await logAdminActivity({
        req,
        action: "process_redemption",
        targetId: redemption.investor,
        resourceId: redemption._id,
        resourceType: "redemption",
        description: `Started processing redemption ${redemption.redemptionCode}.`,
        changes: [
          {
            field: "status",
            oldValue: "approved",
            newValue: "processing",
          },
        ],
        session,
      });

      updatedRedemption = redemption;
    });
  } finally {
    await session.endSession();
  }

  res.status(200).json({
    status: "success",
    message: "Redemption moved into processing.",
    data: {
      redemption: updatedRedemption,
    },
  });
});

/* =====================================================
   COMPLETE REDEMPTION
===================================================== */

exports.completeRedemption = catchAsync(async (req, res, next) => {
  const { redemptionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(redemptionId)) {
    return next(new AppError("Invalid redemption ID.", 400));
  }

  const session = await mongoose.startSession();

  let completedRedemption;

  try {
    await session.withTransaction(async () => {
      const redemption =
        await Redemption.findById(redemptionId).session(session);

      if (!redemption) {
        throw new AppError("Redemption request not found.", 404);
      }

      if (redemption.status !== "processing") {
        throw new AppError(
          "Only redemptions in processing status can be completed.",
          409,
        );
      }

      const investment = await Investment.findById(
        redemption.investment,
      ).session(session);

      if (!investment) {
        throw new AppError(
          "The associated investment could not be found.",
          404,
        );
      }

      const pool = await StrategyPool.findById(redemption.pool).session(
        session,
      );

      if (!pool) {
        throw new AppError("Strategy pool not found.", 404);
      }

      const wallet = await Wallet.findOne({
        investor: redemption.investor,
      }).session(session);

      if (!wallet) {
        throw new AppError("Investor wallet not found.", 404);
      }

      if (wallet.status !== "active") {
        throw new AppError("The investor wallet is not active.", 409);
      }

      const unitsToRedeem = parseUnits(redemption.unitsApproved);

      const remainingUnits = parseUnits(investment.unitsRemaining);

      const reservedUnits = parseUnits(investment.unitsReservedForRedemption);

      const previouslyRedeemedUnits = parseUnits(investment.unitsRedeemed);

      if (
        unitsToRedeem <= 0n ||
        remainingUnits < unitsToRedeem ||
        reservedUnits < unitsToRedeem
      ) {
        throw new AppError(
          "Investment units or redemption reservations are inconsistent.",
          409,
        );
      }

      const grossAmountCents = parseMoney(redemption.grossRedemptionAmount);

      const managementFeeCents = parseMoney(redemption.managementFee);

      const performanceFeeCents = parseMoney(redemption.performanceFee);

      const otherFeeCents = parseMoney(redemption.otherFees);

      const totalFeesCents =
        managementFeeCents + performanceFeeCents + otherFeeCents;

      const netAmountCents = parseMoney(redemption.netRedemptionAmount);

      if (
        grossAmountCents <= 0n ||
        totalFeesCents >= grossAmountCents ||
        grossAmountCents - totalFeesCents !== netAmountCents
      ) {
        throw new AppError(
          "Redemption payout accounting is inconsistent.",
          409,
        );
      }

      const poolCashBefore = parseMoney(pool.cashBalance, "Pool cash balance");

      if (poolCashBefore < netAmountCents) {
        throw new AppError(
          "The strategy pool does not have enough available cash to complete this redemption.",
          409,
        );
      }

      const walletBalanceBefore = parseMoney(wallet.balance, "Wallet balance");

      const poolCashAfter = poolCashBefore - netAmountCents;
      const walletBalanceAfter = walletBalanceBefore + netAmountCents;

      /* =========================================
         UPDATE INVESTMENT UNITS
      ========================================= */

      const newRemainingUnits = remainingUnits - unitsToRedeem;

      const newReservedUnits = reservedUnits - unitsToRedeem;

      const newRedeemedUnits = previouslyRedeemedUnits + unitsToRedeem;

      investment.unitsRemaining = toDecimal128(formatUnits(newRemainingUnits));

      investment.unitsReservedForRedemption = toDecimal128(
        formatUnits(newReservedUnits),
      );

      investment.unitsRedeemed = toDecimal128(formatUnits(newRedeemedUnits));

      investment.totalRedemptionAmount = toDecimal128(
        formatCents(
          parseMoney(investment.totalRedemptionAmount) + grossAmountCents,
        ),
      );

      if (newRemainingUnits === 0n) {
        investment.status = "redeemed";
        investment.fullyRedeemedAt = new Date();
      } else {
        investment.status = "partially_redeemed";
      }

      investment.processedBy = getAdminId(req);

      await investment.save({ session });

      /* =========================================
         UPDATE POOL CASH AND FEE LIABILITIES
      ========================================= */

      pool.cashBalance = toDecimal128(formatCents(poolCashAfter));

      pool.accruedManagementFees = toDecimal128(
        formatCents(
          parseMoney(pool.accruedManagementFees) + managementFeeCents,
        ),
      );

      pool.accruedPerformanceFees = toDecimal128(
        formatCents(
          parseMoney(pool.accruedPerformanceFees) + performanceFeeCents,
        ),
      );

      pool.liabilities = toDecimal128(
        formatCents(parseMoney(pool.liabilities) + otherFeeCents),
      );

      pool.netAssetValue = toDecimal128(
        formatCents(parseMoney(pool.netAssetValue) - grossAmountCents),
      );

      pool.totalUnitsIssued = toDecimal128(
        formatUnits(parseUnits(pool.totalUnitsIssued) - unitsToRedeem),
      );

      if (parseUnits(pool.totalUnitsIssued) < 0n) {
        throw new AppError(
          "The redemption would produce negative pool units.",
          409,
        );
      }

      pool.totalRedemptions = toDecimal128(
        formatCents(parseMoney(pool.totalRedemptions) + grossAmountCents),
      );

      // A fresh pool valuation is required after this redemption.
      // NAV per unit is deliberately not changed here.
      pool.lastValuationAt = null;
      pool.updatedBy = getAdminId(req);

      await pool.save({ session });

      /* =========================================
         CREDIT INVESTOR WALLET
      ========================================= */

      wallet.balance = toDecimal128(formatCents(walletBalanceAfter));

      await wallet.save({ session });

      /* =========================================
         WALLET TRANSACTION
      ========================================= */

      const walletReference = generateReference("NC-RED-WAL");

      const [walletTransaction] = await WalletTransaction.create(
        [
          {
            wallet: wallet._id,
            investor: redemption.investor,
            type: "investment_return",
            amount: toDecimal128(formatCents(netAmountCents)),
            currency: "USD",
            direction: "credit",
            status: "completed",
            reference: walletReference,
            description: `Net proceeds from redemption ${redemption.redemptionCode}.`,
            balanceBefore: toDecimal128(formatCents(walletBalanceBefore)),
            balanceAfter: toDecimal128(formatCents(walletBalanceAfter)),
            processedBy: getAdminId(req),
            completedBy: getAdminId(req),
            completedAt: new Date(),
            metadata: {
              redemptionId: redemption._id,
              redemptionCode: redemption.redemptionCode,
              grossAmount: formatCents(grossAmountCents),
              totalFees: formatCents(totalFeesCents),
            },
          },
        ],
        { session },
      );

      /* =========================================
         POOL TRANSACTION
      ========================================= */

      const poolReference = generateReference("NC-RED-POOL");

      const [poolTransaction] = await PoolTransaction.create(
        [
          {
            transactionCode: generateReference("NC-POOL-TXN"),
            reference: poolReference,
            pool: pool._id,
            strategy: redemption.strategy,
            investor: redemption.investor,
            investment: investment._id,
            currency: "USD",
            transactionType: "redemption",
            direction: "debit",
            amount: toDecimal128(formatCents(netAmountCents)),
            balanceBefore: toDecimal128(formatCents(poolCashBefore)),
            balanceAfter: toDecimal128(formatCents(poolCashAfter)),
            description: `Net cash payout for redemption ${redemption.redemptionCode}.`,
            status: "posted",
            transactionDate: new Date(),
            postedAt: new Date(),
            postedBy: getAdminId(req),
            createdBy: getAdminId(req),
            notes: `Gross redemption: ${formatCents(grossAmountCents)}; fees accrued: ${formatCents(totalFeesCents)}.`,
          },
        ],
        { session },
      );
      /* =========================================
         CREATE FEE RECORDS
      ========================================= */

      const feeRecords = [];

      const feeDefinitions = [
        {
          feeType: "management",
          amount: managementFeeCents,
        },
        {
          feeType: "performance",
          amount: performanceFeeCents,
        },
        {
          feeType: "other",
          amount: otherFeeCents,
        },
      ];

      for (const feeDefinition of feeDefinitions) {
        if (feeDefinition.amount <= 0n) continue;

        const feeReference = generateReference("NC-FEE");

        const [fee] = await Fee.create(
          [
            {
              feeCode: feeReference,
              reference: feeReference,
              strategy: redemption.strategy,
              pool: pool._id,
              investor: redemption.investor,
              investment: investment._id,
              currency: "USD",
              feeType: feeDefinition.feeType,
              calculationMethod: "manual",
              feeRate: 0,
              calculationBase: toDecimal128(formatCents(grossAmountCents)),
              feeAmount: toDecimal128(formatCents(feeDefinition.amount)),
              feePeriodStart: investment.investedAt || redemption.requestedAt,
              feePeriodEnd: new Date(),
              calculatedAt: new Date(),
              status: "accrued",
              poolTransaction: poolTransaction._id,
              createdBy: getAdminId(req),
              approvedBy: getAdminId(req),
              processedBy: getAdminId(req),
              notes: `Fee accrued from redemption ${redemption.redemptionCode}.`,
            },
          ],
          { session },
        );

        feeRecords.push(fee._id);
      }

      /* =========================================
         COMPLETE REDEMPTION
      ========================================= */

      redemption.unitsRedeemed = toDecimal128(formatUnits(unitsToRedeem));

      redemption.walletTransaction = walletTransaction._id;
      redemption.poolTransaction = poolTransaction._id;
      redemption.feeRecords = feeRecords;
      redemption.status = "completed";
      redemption.completedAt = new Date();
      redemption.processedBy = getAdminId(req);

      await redemption.save({ session });

      /* =========================================
         ADMIN AUDIT LOG
      ========================================= */

      await logAdminActivity({
        req,
        action: "complete_redemption",
        targetId: redemption.investor,
        resourceId: redemption._id,
        resourceType: "redemption",
        description: `Completed redemption ${redemption.redemptionCode} and credited ${formatCents(netAmountCents)} USD to the investor wallet.`,
        changes: [
          {
            field: "status",
            oldValue: "processing",
            newValue: "completed",
          },
          {
            field: "unitsRedeemed",
            newValue: formatUnits(unitsToRedeem),
          },
          {
            field: "netRedemptionAmount",
            newValue: formatCents(netAmountCents),
          },
          {
            field: "walletBalance",
            oldValue: formatCents(walletBalanceBefore),
            newValue: formatCents(walletBalanceAfter),
          },
        ],
        session,
      });

      completedRedemption = redemption;
    });
  } finally {
    await session.endSession();
  }

  res.status(200).json({
    status: "success",
    message: "Redemption completed and investor wallet credited successfully.",
    data: {
      redemption: completedRedemption,
    },
  });
});
