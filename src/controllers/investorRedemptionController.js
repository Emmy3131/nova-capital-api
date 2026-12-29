const mongoose = require("mongoose");

const Investment = require("../models/InvestmentModel");
const Redemption = require("../models/RedemptionModel");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =====================================================
   UNIT HELPERS
===================================================== */

const UNIT_SCALE = 100000000n;

const decimalToString = (value) => {
  if (value === undefined || value === null) return "0";
  return value.toString();
};

const parseUnits = (value, fieldName = "Units") => {
  const text = decimalToString(value).trim();

  if (!/^\d+(\.\d{1,8})?$/.test(text)) {
    throw new AppError(
      `${fieldName} must be a valid positive number with up to 8 decimal places.`,
      400,
    );
  }

  const [whole, fraction = ""] = text.split(".");

  return BigInt(whole) * UNIT_SCALE + BigInt(fraction.padEnd(8, "0"));
};

const formatUnits = (units) => {
  const negative = units < 0n;
  const absolute = negative ? -units : units;

  const whole = absolute / UNIT_SCALE;
  const fraction = (absolute % UNIT_SCALE).toString().padStart(8, "0");

  return `${negative ? "-" : ""}${whole}.${fraction}`;
};

const toDecimal128 = (value) => {
  return mongoose.Types.Decimal128.fromString(value);
};

const ACTIVE_REDEMPTION_STATUSES = [
  "pending",
  "under_review",
  "approved",
  "processing",
];

/* =====================================================
   REQUEST REDEMPTION
===================================================== */

exports.requestRedemption = catchAsync(async (req, res, next) => {
  const { investmentId } = req.params;
  const {
    requestType = "partial",
    unitsRequested,
    investorNotes = "",
  } = req.body;

  if (!mongoose.Types.ObjectId.isValid(investmentId)) {
    return next(new AppError("Invalid investment ID.", 400));
  }

  if (!["partial", "full"].includes(requestType)) {
    return next(new AppError("Request type must be partial or full.", 400));
  }

  if (typeof investorNotes !== "string" || investorNotes.length > 1000) {
    return next(
      new AppError("Investor notes must not exceed 1,000 characters.", 400),
    );
  }

  const session = await mongoose.startSession();

  let redemption;

  try {
    await session.withTransaction(async () => {
      const investment = await Investment.findOne({
        _id: investmentId,
        investor: req.user._id,
      }).session(session);

      if (!investment) {
        throw new AppError("Investment not found.", 404);
      }

      if (!["active", "partially_redeemed"].includes(investment.status)) {
        throw new AppError(
          "This investment is not available for redemption.",
          409,
        );
      }

      if (investment.currency !== "USD") {
        throw new AppError(
          "Only USD investments are currently supported.",
          409,
        );
      }

      const now = new Date();

      const availableDate =
        investment.redemptionAvailableAt || investment.lockupEndsAt;

      if (availableDate && new Date(availableDate) > now) {
        throw new AppError(
          `Redemption is not available until ${new Date(
            availableDate,
          ).toISOString()}.`,
          409,
        );
      }

      const remainingUnits = parseUnits(
        investment.unitsRemaining,
        "Remaining investment units",
      );

      const reservedUnits = parseUnits(
        investment.unitsReservedForRedemption,
        "Reserved redemption units",
      );

      if (remainingUnits <= 0n) {
        throw new AppError("This investment has no remaining units.", 409);
      }

      const availableUnits = remainingUnits - reservedUnits;

      if (availableUnits <= 0n) {
        throw new AppError(
          "All remaining investment units are already reserved for redemption.",
          409,
        );
      }

      let requestedUnits;

      if (requestType === "full") {
        if (reservedUnits > 0n) {
          throw new AppError(
            "A full redemption cannot be requested while another redemption request is outstanding for this investment.",
            409,
          );
        }

        requestedUnits = remainingUnits;
      } else {
        if (
          unitsRequested === undefined ||
          unitsRequested === null ||
          String(unitsRequested).trim() === ""
        ) {
          throw new AppError(
            "Provide the number of units you want to redeem.",
            400,
          );
        }

        requestedUnits = parseUnits(
          unitsRequested,
          "Requested redemption units",
        );

        if (requestedUnits <= 0n) {
          throw new AppError(
            "Requested redemption units must be greater than zero.",
            400,
          );
        }

        if (requestedUnits > availableUnits) {
          throw new AppError(
            `You can request a maximum of ${formatUnits(
              availableUnits,
            )} currently available units.`,
            409,
          );
        }

        if (requestedUnits === remainingUnits) {
          throw new AppError(
            "Use requestType 'full' when redeeming all remaining units.",
            400,
          );
        }
      }

      // Reserve the requested units in the investment ledger.
      investment.unitsReservedForRedemption = toDecimal128(
        formatUnits(reservedUnits + requestedUnits),
      );

      await investment.save({ session });

      const [createdRedemption] = await Redemption.create(
        [
          {
            investor: req.user._id,
            investment: investment._id,
            strategy: investment.strategy,
            pool: investment.pool,
            currency: investment.currency,
            unitsRequested: toDecimal128(formatUnits(requestedUnits)),
            requestType,
            status: "pending",
            investorNotes: investorNotes.trim(),
            requestedAt: now,
          },
        ],
        { session },
      );

      redemption = createdRedemption;
    });
  } finally {
    await session.endSession();
  }

  res.status(201).json({
    status: "success",
    message: "Redemption request submitted successfully.",
    data: {
      redemption,
    },
  });
});

/* =====================================================
   GET MY REDEMPTION REQUESTS
===================================================== */

exports.getMyRedemptions = catchAsync(async (req, res, next) => {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);

  const filter = {
    investor: req.user._id,
  };

  if (req.query.status) {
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

    if (!allowedStatuses.includes(req.query.status)) {
      return next(new AppError("Invalid redemption status filter.", 400));
    }

    filter.status = req.query.status;
  }

  if (req.query.investmentId) {
    if (!mongoose.Types.ObjectId.isValid(req.query.investmentId)) {
      return next(new AppError("Invalid investment ID.", 400));
    }

    filter.investment = req.query.investmentId;
  }

  const [redemptions, total] = await Promise.all([
    Redemption.find(filter)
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

exports.getMyRedemption = catchAsync(async (req, res, next) => {
  const { redemptionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(redemptionId)) {
    return next(new AppError("Invalid redemption ID.", 400));
  }

  const redemption = await Redemption.findOne({
    _id: redemptionId,
    investor: req.user._id,
  })
    .populate("strategy", "name strategyCode")
    .populate("investment", "investmentCode")
    .populate("pool", "status navPerUnit lastValuationAt");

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
   CANCEL PENDING REDEMPTION
===================================================== */

exports.cancelRedemption = catchAsync(async (req, res, next) => {
  const { redemptionId } = req.params;
  const { cancellationReason = "" } = req.body;

  if (!mongoose.Types.ObjectId.isValid(redemptionId)) {
    return next(new AppError("Invalid redemption ID.", 400));
  }

  if (
    typeof cancellationReason !== "string" ||
    cancellationReason.length > 1000
  ) {
    return next(
      new AppError(
        "Cancellation reason must not exceed 1,000 characters.",
        400,
      ),
    );
  }

  const session = await mongoose.startSession();

  let cancelledRedemption;

  try {
    await session.withTransaction(async () => {
      const redemption = await Redemption.findOne({
        _id: redemptionId,
        investor: req.user._id,
      }).session(session);

      if (!redemption) {
        throw new AppError("Redemption request not found.", 404);
      }

      if (redemption.status !== "pending") {
        throw new AppError(
          "Only pending redemption requests can be cancelled.",
          409,
        );
      }

      const investment = await Investment.findOne({
        _id: redemption.investment,
        investor: req.user._id,
      }).session(session);

      if (!investment) {
        throw new AppError(
          "The investment associated with this redemption could not be found.",
          404,
        );
      }

      const reservedUnits = parseUnits(
        investment.unitsReservedForRedemption,
        "Reserved redemption units",
      );

      const requestedUnits = parseUnits(
        redemption.unitsRequested,
        "Requested redemption units",
      );

      if (reservedUnits < requestedUnits) {
        throw new AppError(
          "Redemption reservation accounting is inconsistent. Contact an administrator.",
          409,
        );
      }

      investment.unitsReservedForRedemption = toDecimal128(
        formatUnits(reservedUnits - requestedUnits),
      );

      await investment.save({ session });

      redemption.status = "cancelled";
      redemption.cancelledAt = new Date();
      redemption.cancellationReason = cancellationReason.trim();

      await redemption.save({ session });

      cancelledRedemption = redemption;
    });
  } finally {
    await session.endSession();
  }

  res.status(200).json({
    status: "success",
    message: "Redemption request cancelled successfully.",
    data: {
      redemption: cancelledRedemption,
    },
  });
});
