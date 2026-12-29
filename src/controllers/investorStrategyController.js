const mongoose = require("mongoose");

const Strategy = require("../models/StrategyModel");
const StrategyPool = require("../models/StrategyPoolModel");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =========================================
   HELPERS
========================================= */

const serializeMoney = (value) => {
  if (value === null || value === undefined) {
    return null;
  }

  return value.toString();
};

const formatPool = (pool) => {
  if (!pool) return null;

  return {
    currency: pool.currency,
    netAssetValue: serializeMoney(pool.netAssetValue),
    navPerUnit: serializeMoney(pool.navPerUnit),
    lastValuationAt: pool.lastValuationAt,
  };
};

const formatStrategy = (strategy, pool = null) => ({
  id: strategy._id,
  strategyCode: strategy.strategyCode,
  name: strategy.name,
  description: strategy.description,
  investmentObjective: strategy.investmentObjective,
  strategyType: strategy.strategyType,
  riskLevel: strategy.riskLevel,
  currency: strategy.currency,

  minimumInvestment: serializeMoney(strategy.minimumInvestment),
  maximumInvestment: serializeMoney(strategy.maximumInvestment),

  managementFeeRate: strategy.managementFeeRate,
  managementFeeFrequency: strategy.managementFeeFrequency,

  performanceFeeRate: strategy.performanceFeeRate,
  performanceFeeCalculation: strategy.performanceFeeCalculation,
  performanceFeeFrequency: strategy.performanceFeeFrequency,

  lockupPeriodDays: strategy.lockupPeriodDays,
  redemptionNoticeDays: strategy.redemptionNoticeDays,

  benchmark: strategy.benchmark,
  riskDisclosure: strategy.riskDisclosure,

  isFeatured: strategy.isFeatured,
  status: strategy.status,

  pool: formatPool(pool),

  createdAt: strategy.createdAt,
  updatedAt: strategy.updatedAt,
});

/* =========================================
   GET ACTIVE STRATEGIES
   INVESTOR ACCESS
========================================= */

exports.getActiveStrategies = catchAsync(async (req, res) => {
  const {
    search,
    strategyType,
    riskLevel,
    featured,
    page = 1,
    limit = 10,
  } = req.query;

  const currentPage = Math.max(parseInt(page, 10) || 1, 1);
  const pageLimit = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 50);

  const filter = {
    status: "active",
  };

  if (strategyType) {
    filter.strategyType = strategyType;
  }

  if (riskLevel) {
    filter.riskLevel = riskLevel;
  }

  if (featured === "true") {
    filter.isFeatured = true;
  } else if (featured === "false") {
    filter.isFeatured = false;
  }

  if (search && search.trim()) {
    const escapedSearch = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    filter.$or = [
      { name: { $regex: escapedSearch, $options: "i" } },
      { description: { $regex: escapedSearch, $options: "i" } },
      { strategyCode: { $regex: escapedSearch, $options: "i" } },
    ];
  }

  const skip = (currentPage - 1) * pageLimit;

  const [strategies, total] = await Promise.all([
    Strategy.find(filter)
      .sort({ isFeatured: -1, createdAt: -1 })
      .skip(skip)
      .limit(pageLimit)
      .lean(),

    Strategy.countDocuments(filter),
  ]);

  const strategyIds = strategies.map((strategy) => strategy._id);

  const pools = strategyIds.length
    ? await StrategyPool.find({
        strategy: { $in: strategyIds },
        status: "open",
      })
        .select("strategy currency netAssetValue navPerUnit lastValuationAt")
        .lean()
    : [];

  const poolMap = new Map(
    pools.map((pool) => [pool.strategy.toString(), pool]),
  );

  const formattedStrategies = strategies.map((strategy) =>
    formatStrategy(strategy, poolMap.get(strategy._id.toString()) || null),
  );

  res.status(200).json({
    status: "success",
    results: formattedStrategies.length,
    pagination: {
      page: currentPage,
      limit: pageLimit,
      total,
      totalPages: Math.ceil(total / pageLimit),
    },
    data: {
      strategies: formattedStrategies,
    },
  });
});

/* =========================================
   GET ONE ACTIVE STRATEGY
   INVESTOR ACCESS
========================================= */

exports.getActiveStrategy = catchAsync(async (req, res, next) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return next(new AppError("Invalid strategy ID.", 400));
  }

  const strategy = await Strategy.findOne({
    _id: id,
    status: "active",
  }).lean();

  if (!strategy) {
    return next(new AppError("Active investment strategy not found.", 404));
  }

  const pool = await StrategyPool.findOne({
    strategy: strategy._id,
    status: "open",
  })
    .select("strategy currency netAssetValue navPerUnit lastValuationAt")
    .lean();

  res.status(200).json({
    status: "success",
    data: {
      strategy: formatStrategy(strategy, pool),
    },
  });
});
