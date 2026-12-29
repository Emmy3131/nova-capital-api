const mongoose = require("mongoose");

const Investment = require("../models/InvestmentModel");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =====================================================
   HELPERS
===================================================== */

const UNIT_SCALE = 100000000n;
const NAV_DENOMINATOR = 100000000000000n;

const decimalToString = (value) => {
  if (value === undefined || value === null) return "0";
  return value.toString();
};

const parseScaled = (value, fieldName = "Value") => {
  const text = decimalToString(value).trim();

  if (!/^\d+(\.\d{1,8})?$/.test(text)) {
    throw new AppError(`${fieldName} is invalid.`, 409);
  }

  const [whole, fraction = ""] = text.split(".");

  return (
    BigInt(whole) * UNIT_SCALE +
    BigInt(fraction.padEnd(8, "0"))
  );
};

const formatUnits = (value) => {
  const whole = value / UNIT_SCALE;
  const fraction = (value % UNIT_SCALE)
    .toString()
    .padStart(8, "0");

  return `${whole}.${fraction}`;
};

const formatMoney = (cents) => {
  return `${cents / 100n}.${(cents % 100n)
    .toString()
    .padStart(2, "0")}`;
};

const calculateCurrentValue = (units, navPerUnit) => {
  const unitsScaled = parseScaled(
    units,
    "Remaining investment units"
  );

  const navScaled = parseScaled(
    navPerUnit,
    "Pool NAV per unit"
  );

  return (
    unitsScaled * navScaled +
    NAV_DENOMINATOR / 2n
  ) / NAV_DENOMINATOR;
};

const getPagination = (query) => {
  const page = Math.max(parseInt(query.page, 10) || 1, 1);

  const limit = Math.min(
    Math.max(parseInt(query.limit, 10) || 10, 1),
    100
  );

  return { page, limit };
};

/* =====================================================
   GET INVESTOR INVESTMENTS
===================================================== */

exports.getMyInvestments = catchAsync(async (req, res, next) => {
  const { page, limit } = getPagination(req.query);

  const filter = {
    investor: req.user._id,
  };

  const allowedStatuses = [
    "pending",
    "active",
    "partially_redeemed",
    "redeemed",
    "cancelled",
  ];

  if (req.query.status) {
    if (!allowedStatuses.includes(req.query.status)) {
      return next(
        new AppError("Invalid investment status filter.", 400)
      );
    }

    filter.status = req.query.status;
  }

  if (req.query.strategyId) {
    if (!mongoose.Types.ObjectId.isValid(req.query.strategyId)) {
      return next(new AppError("Invalid strategy ID.", 400));
    }

    filter.strategy = req.query.strategyId;
  }

  const [investments, total] = await Promise.all([
    Investment.find(filter)
      .populate("strategy", "name strategyCode strategyType riskLevel")
      .populate(
        "pool",
        "status navPerUnit lastValuationAt valuationVersion"
      )
      .sort({ investedAt: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),

    Investment.countDocuments(filter),
  ]);

  const results = investments.map((investment) => {
    const pool = investment.pool;

    const remainingUnits = decimalToString(
      investment.unitsRemaining
    );

    const reservedUnits = decimalToString(
      investment.unitsReservedForRedemption
    );

    const currentNavPerUnit = pool
      ? decimalToString(pool.navPerUnit)
      : "0";

    const currentValueCents =
      pool && pool.navPerUnit
        ? calculateCurrentValue(
            investment.unitsRemaining,
            pool.navPerUnit
          )
        : 0n;

    return {
      ...investment.toObject(),
      valuation: {
        remainingUnits,
        reservedUnits,
        availableUnits: formatUnits(
          parseScaled(remainingUnits) -
            parseScaled(reservedUnits)
        ),
        currentNavPerUnit,
        currentValue: formatMoney(currentValueCents),
        lastValuationAt: pool?.lastValuationAt || null,
        valuationVersion: pool?.valuationVersion ?? null,
        valuationAvailable: Boolean(
          pool?.lastValuationAt && pool?.navPerUnit
        ),
      },
    };
  });

  res.status(200).json({
    status: "success",
    results: results.length,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
    data: {
      investments: results,
    },
  });
});

/* =====================================================
   GET INVESTMENT SUMMARY
===================================================== */

exports.getMyInvestmentSummary = catchAsync(
  async (req, res, next) => {
    const investments = await Investment.find({
      investor: req.user._id,
    }).populate(
      "pool",
      "status navPerUnit lastValuationAt"
    );

    let totalSubscribedCapitalCents = 0n;
    let totalCurrentValueCents = 0n;
    let totalRemainingUnits = 0n;
    let totalReservedUnits = 0n;

    let activeInvestments = 0;
    let partiallyRedeemedInvestments = 0;
    let fullyRedeemedInvestments = 0;
    let pendingInvestments = 0;

    let investmentsWithoutCurrentValuation = 0;

    for (const investment of investments) {
      totalSubscribedCapitalCents += BigInt(
        Math.round(Number(investment.investedAmount.toString()) * 100)
      );

      if (investment.status === "active") {
        activeInvestments += 1;
      }

      if (investment.status === "partially_redeemed") {
        partiallyRedeemedInvestments += 1;
      }

      if (investment.status === "redeemed") {
        fullyRedeemedInvestments += 1;
      }

      if (investment.status === "pending") {
        pendingInvestments += 1;
      }

      const remainingUnits = parseScaled(
        investment.unitsRemaining
      );

      const reservedUnits = parseScaled(
        investment.unitsReservedForRedemption
      );

      totalRemainingUnits += remainingUnits;
      totalReservedUnits += reservedUnits;

      const pool = investment.pool;

      if (
        pool &&
        pool.lastValuationAt &&
        pool.navPerUnit
      ) {
        totalCurrentValueCents += calculateCurrentValue(
          investment.unitsRemaining,
          pool.navPerUnit
        );
      } else if (remainingUnits > 0n) {
        investmentsWithoutCurrentValuation += 1;
      }
    }

    res.status(200).json({
      status: "success",
      data: {
        summary: {
          totalInvestments: investments.length,
          activeInvestments,
          partiallyRedeemedInvestments,
          fullyRedeemedInvestments,
          pendingInvestments,
          totalSubscribedCapital: formatMoney(
            totalSubscribedCapitalCents
          ),
          totalCurrentValue: formatMoney(
            totalCurrentValueCents
          ),
          totalRemainingUnits: formatUnits(
            totalRemainingUnits
          ),
          totalUnitsReservedForRedemption: formatUnits(
            totalReservedUnits
          ),
          investmentsWithoutCurrentValuation,
        },
      },
    });
  }
);

/* =====================================================
   GET SINGLE INVESTMENT
===================================================== */

exports.getMyInvestment = catchAsync(async (req, res, next) => {
  const { investmentId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(investmentId)) {
    return next(new AppError("Invalid investment ID.", 400));
  }

  const investment = await Investment.findOne({
    _id: investmentId,
    investor: req.user._id,
  })
    .populate(
      "strategy",
      "name strategyCode description strategyType riskLevel benchmark"
    )
    .populate(
      "pool",
      "status navPerUnit lastValuationAt valuationVersion"
    );

  if (!investment) {
    return next(new AppError("Investment not found.", 404));
  }

  const pool = investment.pool;

  const currentValueCents =
    pool && pool.navPerUnit
      ? calculateCurrentValue(
          investment.unitsRemaining,
          pool.navPerUnit
        )
      : 0n;

  const remainingUnits = parseScaled(
    investment.unitsRemaining
  );

  const reservedUnits = parseScaled(
    investment.unitsReservedForRedemption
  );

  const investmentData = {
    ...investment.toObject(),
    valuation: {
      remainingUnits: formatUnits(remainingUnits),
      redeemedUnits: decimalToString(
        investment.unitsRedeemed
      ),
      reservedUnits: formatUnits(reservedUnits),
      availableUnits: formatUnits(
        remainingUnits - reservedUnits
      ),
      currentNavPerUnit: pool
        ? decimalToString(pool.navPerUnit)
        : "0",
      currentValue: formatMoney(currentValueCents),
      lastValuationAt: pool?.lastValuationAt || null,
      valuationVersion: pool?.valuationVersion ?? null,
      valuationAvailable: Boolean(
        pool?.lastValuationAt && pool?.navPerUnit
      ),
    },
  };

  res.status(200).json({
    status: "success",
    data: {
      investment: investmentData,
    },
  });
});
