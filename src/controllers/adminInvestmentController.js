const mongoose = require("mongoose");

const Investment = require("../models/InvestmentModel");
const Strategy = require("../models/StrategyModel");
const StrategyPool = require("../models/StrategyPoolModel");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =========================================
   HELPERS
========================================= */

const parseMoneyToCents = (value) => {
  if (value === undefined || value === null) return 0n;

  const amount = value.toString().trim();

  if (!/^\d+(\.\d{1,2})?$/.test(amount)) {
    throw new Error("Invalid monetary value in investment record.");
  }

  const [whole, decimal = ""] = amount.split(".");

  return BigInt(whole) * 100n + BigInt(decimal.padEnd(2, "0"));
};

const formatCents = (cents) => {
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;

  const whole = absolute / 100n;
  const decimal = (absolute % 100n).toString().padStart(2, "0");

  return `${negative ? "-" : ""}${whole}.${decimal}`;
};

const parseUnits = (value) => {
  if (value === undefined || value === null) return 0n;

  const amount = value.toString().trim();

  if (!/^\d+(\.\d{1,8})?$/.test(amount)) {
    throw new Error("Invalid investment units.");
  }

  const [whole, decimal = ""] = amount.split(".");

  return BigInt(whole) * 100000000n + BigInt(decimal.padEnd(8, "0"));
};

const formatUnits = (units) => {
  const negative = units < 0n;
  const absolute = negative ? -units : units;

  const whole = absolute / 100000000n;
  const decimal = (absolute % 100000000n).toString().padStart(8, "0");

  return `${negative ? "-" : ""}${whole}.${decimal}`;
};

const calculateCurrentValue = (investment) => {
  if (!investment.pool || !investment.pool.navPerUnit) {
    return null;
  }

  const remainingUnits = parseUnits(investment.unitsRemaining);

  const navPerUnit = parseUnits(investment.pool.navPerUnit);

  const valueInCents = (remainingUnits * navPerUnit) / 100000000000000n;

  return formatCents(valueInCents);
};

const serializeInvestment = (investment) => {
  const data = investment.toObject ? investment.toObject() : investment;

  const currentValue = calculateCurrentValue(data);

  return {
    ...data,
    currentValue,
    valuationAvailable: Boolean(
      data.pool && data.pool.lastValuationAt && data.pool.navPerUnit,
    ),
    unitsAvailable: formatUnits(
      parseUnits(data.unitsRemaining) -
        parseUnits(data.unitsReservedForRedemption),
    ),
  };
};

/* =========================================
   GET ALL INVESTMENTS
========================================= */

exports.getAllInvestments = catchAsync(async (req, res, next) => {
  const {
    status,
    strategyId,
    investorId,
    search,
    page = 1,
    limit = 20,
  } = req.query;

  const filter = {};

  if (status) {
    const allowedStatuses = [
      "pending",
      "active",
      "partially_redeemed",
      "redeemed",
      "cancelled",
    ];

    if (!allowedStatuses.includes(status)) {
      return next(new AppError("Invalid investment status filter.", 400));
    }

    filter.status = status;
  }

  if (strategyId) {
    if (!mongoose.Types.ObjectId.isValid(strategyId)) {
      return next(new AppError("Invalid strategy ID.", 400));
    }

    filter.strategy = strategyId;
  }

  if (investorId) {
    if (!mongoose.Types.ObjectId.isValid(investorId)) {
      return next(new AppError("Invalid investor ID.", 400));
    }

    filter.investor = investorId;
  }

  if (search && search.trim()) {
    const searchRegex = new RegExp(
      search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      "i",
    );

    filter.$or = [{ investmentCode: searchRegex }, { reference: searchRegex }];
  }

  const currentPage = Math.max(parseInt(page, 10) || 1, 1);
  const pageLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);

  const skip = (currentPage - 1) * pageLimit;

  const [investments, total] = await Promise.all([
    Investment.find(filter)
      .populate({
        path: "investor",
        select: "firstName lastName email",
      })
      .populate({
        path: "strategy",
        select: "strategyCode name strategyType riskLevel status",
      })
      .populate({
        path: "pool",
        select:
          "navPerUnit netAssetValue lastValuationAt valuationVersion status",
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(pageLimit)
      .lean(),

    Investment.countDocuments(filter),
  ]);

  const results = investments.map(serializeInvestment);

  res.status(200).json({
    status: "success",
    results: results.length,
    pagination: {
      total,
      page: currentPage,
      limit: pageLimit,
      totalPages: Math.ceil(total / pageLimit),
    },
    data: {
      investments: results,
    },
  });
});

/* =========================================
   GET INVESTMENT STATISTICS
========================================= */

exports.getInvestmentStatistics = catchAsync(async (req, res, next) => {
  const investments = await Investment.find({
    status: {
      $in: ["active", "partially_redeemed", "redeemed", "pending"],
    },
  })
    .select("investedAmount unitsRemaining unitsReservedForRedemption status")
    .populate({
      path: "pool",
      select: "navPerUnit lastValuationAt",
    })
    .lean();

  let totalSubscribedCapital = 0n;
  let totalCurrentValue = 0n;
  let totalRemainingUnits = 0n;
  let totalReservedUnits = 0n;

  let activeCount = 0;
  let partiallyRedeemedCount = 0;
  let redeemedCount = 0;
  let pendingCount = 0;
  let unavailableValuationCount = 0;

  for (const investment of investments) {
    totalSubscribedCapital += parseMoneyToCents(investment.investedAmount);

    totalRemainingUnits += parseUnits(investment.unitsRemaining);

    totalReservedUnits += parseUnits(investment.unitsReservedForRedemption);

    if (investment.status === "active") activeCount++;
    if (investment.status === "partially_redeemed") {
      partiallyRedeemedCount++;
    }
    if (investment.status === "redeemed") redeemedCount++;
    if (investment.status === "pending") pendingCount++;

    if (
      investment.pool &&
      investment.pool.navPerUnit &&
      investment.pool.lastValuationAt
    ) {
      const units = parseUnits(investment.unitsRemaining);
      const nav = parseUnits(investment.pool.navPerUnit);

      totalCurrentValue += (units * nav) / 100000000000000n;
    } else {
      unavailableValuationCount++;
    }
  }

  res.status(200).json({
    status: "success",
    data: {
      statistics: {
        totalInvestments: investments.length,
        activeInvestments: activeCount,
        partiallyRedeemedInvestments: partiallyRedeemedCount,
        redeemedInvestments: redeemedCount,
        pendingInvestments: pendingCount,
        totalSubscribedCapital: formatCents(totalSubscribedCapital),
        totalCurrentValue: formatCents(totalCurrentValue),
        totalRemainingUnits: formatUnits(totalRemainingUnits),
        totalReservedUnits: formatUnits(totalReservedUnits),
        unavailableValuationCount,
        currency: "USD",
      },
    },
  });
});

/* =========================================
   GET ONE INVESTMENT
========================================= */

exports.getInvestment = catchAsync(async (req, res, next) => {
  const { investmentId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(investmentId)) {
    return next(new AppError("Invalid investment ID.", 400));
  }

  const investment = await Investment.findById(investmentId)
    .populate({
      path: "investor",
      select: "firstName lastName email",
    })
    .populate({
      path: "strategy",
    })
    .populate({
      path: "pool",
      select:
        "cashBalance openPositionsMarketValue otherAssets liabilities accruedManagementFees accruedPerformanceFees netAssetValue totalUnitsIssued navPerUnit lastValuationAt valuationVersion status",
    })
    .populate({
      path: "processedBy",
      select: "firstName lastName email",
    });

  if (!investment) {
    return next(new AppError("Investment not found.", 404));
  }

  res.status(200).json({
    status: "success",
    data: {
      investment: serializeInvestment(investment),
    },
  });
});
