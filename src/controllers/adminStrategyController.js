const mongoose = require("mongoose");

const Strategy = require("../models/StrategyModel");
const StrategyPool = require("../models/StrategyPoolModel");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");
const logAdminActivity = require("../utils/adminActivityLogger");

/* =====================================================
   HELPERS
===================================================== */

const isValidObjectId = (id) => mongoose.isValidObjectId(id);

const normalizeError = (error) => {
  if (error instanceof AppError) {
    return error;
  }

  if (error.code === 11000) {
    return new AppError(
      "A strategy or pool with this code already exists.",
      409
    );
  }

  return error;
};

const serializeValue = (value) => {
  if (value === null || value === undefined) {
    return value;
  }

  if (
    value &&
    typeof value === "object" &&
    typeof value.toString === "function"
  ) {
    return value.toString();
  }

  return value;
};

const createChanges = (oldValues, newValues) => {
  return Object.keys(newValues).map((field) => ({
    field,
    oldValue: serializeValue(oldValues[field]),
    newValue: serializeValue(newValues[field]),
  }));
};

const runTransaction = async (callback) => {
  const session = await mongoose.startSession();

  try {
    let result;

    await session.withTransaction(async () => {
      result = await callback(session);
    });

    return result;
  } finally {
    await session.endSession();
  }
};

const getStrategyById = async (id) => {
  if (!isValidObjectId(id)) {
    throw new AppError("Invalid strategy ID.", 400);
  }

  const strategy = await Strategy.findById(id);

  if (!strategy) {
    throw new AppError("Strategy not found.", 404);
  }

  return strategy;
};

const validateAdmin = (req) => {
  if (
    !req.user ||
    req.user.role !== "admin" ||
    !req.user._id
  ) {
    throw new AppError(
      "Administrator authentication is required.",
      403
    );
  }
};

/* =====================================================
   CREATE STRATEGY

   Creates the strategy and its pool inside one
   MongoDB transaction.

   New strategies begin in draft status.
===================================================== */

exports.createStrategy = catchAsync(async (req, res) => {
  validateAdmin(req);

  const {
    strategyCode,
    name,
    description,
    investmentObjective,
    strategyType,
    riskLevel,
    currency,
    minimumInvestment,
    maximumInvestment,
    managementFeeRate,
    managementFeeFrequency,
    performanceFeeRate,
    performanceFeeCalculation,
    performanceFeeFrequency,
    lockupPeriodDays,
    redemptionNoticeDays,
    benchmark,
    riskDisclosure,
    isFeatured,
    externalAccountReference,
  } = req.body;

  if (!strategyCode || !name || !description) {
    throw new AppError(
      "Strategy code, name and description are required.",
      400
    );
  }

  const normalizedCode = String(strategyCode)
    .trim()
    .toUpperCase();

  if (!/^[A-Z0-9_-]+$/.test(normalizedCode)) {
    throw new AppError(
      "Strategy code can only contain letters, numbers, hyphens and underscores.",
      400
    );
  }

  if (normalizedCode.length > 30) {
    throw new AppError(
      "Strategy code cannot exceed 30 characters.",
      400
    );
  }

  const poolCode = `${normalizedCode}-POOL`;

  try {
    const result = await runTransaction(async (session) => {
      const existingStrategy = await Strategy.findOne({
        strategyCode: normalizedCode,
      }).session(session);

      if (existingStrategy) {
        throw new AppError(
          "A strategy with this code already exists.",
          409
        );
      }

      const [strategy] = await Strategy.create(
        [
          {
            strategyCode: normalizedCode,
            name,
            description,
            investmentObjective,
            strategyType,
            riskLevel,
            currency: currency || "USD",
            minimumInvestment,
            maximumInvestment:
              maximumInvestment === "" ||
              maximumInvestment === undefined
                ? null
                : maximumInvestment,
            managementFeeRate,
            managementFeeFrequency,
            performanceFeeRate,
            performanceFeeCalculation,
            performanceFeeFrequency,
            lockupPeriodDays,
            redemptionNoticeDays,
            benchmark,
            riskDisclosure,
            isFeatured: isFeatured === true,
            status: "draft",
            createdBy: req.user._id,
          },
        ],
        { session }
      );

      const [pool] = await StrategyPool.create(
        [
          {
            poolCode,
            strategy: strategy._id,
            name: `${strategy.name} Pool`,
            currency: strategy.currency,
            status: "initializing",
            externalAccountReference:
              externalAccountReference || null,
            createdBy: req.user._id,
          },
        ],
        { session }
      );

      await logAdminActivity({
        req,
        action: "create_strategy",
        resourceType: "strategy",
        resourceId: strategy._id,
        description: `Created investment strategy: ${strategy.name}.`,
        changes: [
          {
            field: "status",
            oldValue: null,
            newValue: "draft",
          },
          {
            field: "poolCode",
            oldValue: null,
            newValue: pool.poolCode,
          },
        ],
        session,
      });

      return { strategy, pool };
    });

    res.status(201).json({
      status: "success",
      message: "Investment strategy and pool created successfully.",
      data: result,
    });
  } catch (error) {
    throw normalizeError(error);
  }
});

/* =====================================================
   GET ALL STRATEGIES

   Supports:
   - Pagination
   - Search
   - Status filtering
   - Strategy type filtering
   - Risk level filtering
   - Featured filtering
===================================================== */

exports.getAllStrategies = catchAsync(async (req, res) => {
  validateAdmin(req);

  const {
    search,
    status,
    strategyType,
    riskLevel,
    featured,
    page = 1,
    limit = 20,
  } = req.query;

  const currentPage = Math.max(parseInt(page, 10) || 1, 1);
  const perPage = Math.min(
    Math.max(parseInt(limit, 10) || 20, 1),
    100
  );

  const filter = {};

  if (status) {
    filter.status = status;
  }

  if (strategyType) {
    filter.strategyType = strategyType;
  }

  if (riskLevel) {
    filter.riskLevel = riskLevel;
  }

  if (featured !== undefined) {
    if (!["true", "false"].includes(featured)) {
      throw new AppError(
        "Featured filter must be true or false.",
        400
      );
    }

    filter.isFeatured = featured === "true";
  }

  if (search && search.trim()) {
    const escapedSearch = search.trim().replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&"
    );

    filter.$or = [
      { name: { $regex: escapedSearch, $options: "i" } },
      {
        strategyCode: {
          $regex: escapedSearch,
          $options: "i",
        },
      },
    ];
  }

  const skip = (currentPage - 1) * perPage;

  const [strategies, total] = await Promise.all([
    Strategy.find(filter)
      .populate("createdBy", "firstName lastName email")
      .populate("updatedBy", "firstName lastName email")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(perPage),

    Strategy.countDocuments(filter),
  ]);

  res.status(200).json({
    status: "success",
    results: strategies.length,
    pagination: {
      total,
      page: currentPage,
      limit: perPage,
      totalPages: Math.ceil(total / perPage),
    },
    data: {
      strategies,
    },
  });
});

/* =====================================================
   GET ONE STRATEGY

   Returns strategy information and its pool.
===================================================== */

exports.getStrategy = catchAsync(async (req, res) => {
  validateAdmin(req);

  const strategy = await getStrategyById(req.params.id);

  const pool = await StrategyPool.findOne({
    strategy: strategy._id,
  });

  res.status(200).json({
    status: "success",
    data: {
      strategy,
      pool,
    },
  });
});

/* =====================================================
   UPDATE STRATEGY

   Strategy status and featured status must be
   changed through their dedicated endpoints.

   Fee terms cannot be changed after subscriptions
   have entered the pool.
===================================================== */

exports.updateStrategy = catchAsync(async (req, res) => {
  validateAdmin(req);

  const allowedFields = [
    "name",
    "description",
    "investmentObjective",
    "strategyType",
    "riskLevel",
    "minimumInvestment",
    "maximumInvestment",
    "managementFeeRate",
    "managementFeeFrequency",
    "performanceFeeRate",
    "performanceFeeCalculation",
    "performanceFeeFrequency",
    "lockupPeriodDays",
    "redemptionNoticeDays",
    "benchmark",
    "riskDisclosure",
  ];

  const updates = {};

  for (const field of allowedFields) {
    if (Object.prototype.hasOwnProperty.call(req.body, field)) {
      updates[field] = req.body[field];
    }
  }

  if (Object.keys(updates).length === 0) {
    throw new AppError(
      "No valid strategy fields were provided for update.",
      400
    );
  }

  try {
    const strategy = await runTransaction(async (session) => {
      const currentStrategy = await Strategy.findById(
        req.params.id
      ).session(session);

      if (!currentStrategy) {
        throw new AppError("Strategy not found.", 404);
      }

      const pool = await StrategyPool.findOne({
        strategy: currentStrategy._id,
      }).session(session);

      const feeFields = [
        "managementFeeRate",
        "managementFeeFrequency",
        "performanceFeeRate",
        "performanceFeeCalculation",
        "performanceFeeFrequency",
      ];

      const changesFeeTerms = feeFields.some((field) =>
        Object.prototype.hasOwnProperty.call(updates, field)
      );

      if (
        changesFeeTerms &&
        pool &&
        Number(pool.totalSubscriptions.toString()) > 0
      ) {
        throw new AppError(
          "Fee terms cannot be changed after the strategy has received subscriptions.",
          409
        );
      }

      const oldValues = {};

      for (const field of Object.keys(updates)) {
        oldValues[field] = currentStrategy[field];
        currentStrategy[field] = updates[field];
      }

      currentStrategy.updatedBy = req.user._id;

      await currentStrategy.save({ session });

      await logAdminActivity({
        req,
        action: "update_strategy",
        resourceType: "strategy",
        resourceId: currentStrategy._id,
        description: `Updated investment strategy: ${currentStrategy.name}.`,
        changes: createChanges(oldValues, updates),
        session,
      });

      return currentStrategy;
    });

    res.status(200).json({
      status: "success",
      message: "Investment strategy updated successfully.",
      data: {
        strategy,
      },
    });
  } catch (error) {
    throw normalizeError(error);
  }
});

/* =====================================================
   ACTIVATE STRATEGY

   Only draft or paused strategies can be activated.
   The associated pool is opened at the same time.
===================================================== */

exports.activateStrategy = catchAsync(async (req, res) => {
  validateAdmin(req);

  try {
    const result = await runTransaction(async (session) => {
      const strategy = await Strategy.findById(
        req.params.id
      ).session(session);

      if (!strategy) {
        throw new AppError("Strategy not found.", 404);
      }

      if (!["draft", "paused"].includes(strategy.status)) {
        throw new AppError(
          "Only draft or paused strategies can be activated.",
          409
        );
      }

      const pool = await StrategyPool.findOne({
        strategy: strategy._id,
      }).session(session);

      if (!pool) {
        throw new AppError(
          "The strategy pool could not be found.",
          404
        );
      }

      if (["closing", "closed"].includes(pool.status)) {
        throw new AppError(
          "A closing or closed pool cannot be reopened.",
          409
        );
      }

      const previousStatus = strategy.status;
      const previousPoolStatus = pool.status;

      strategy.status = "active";
      strategy.updatedBy = req.user._id;

      pool.status = "open";
      pool.updatedBy = req.user._id;

      await strategy.save({ session });
      await pool.save({ session });

      await logAdminActivity({
        req,
        action: "activate_strategy",
        resourceType: "strategy",
        resourceId: strategy._id,
        description: `Activated investment strategy: ${strategy.name}.`,
        changes: [
          {
            field: "status",
            oldValue: previousStatus,
            newValue: "active",
          },
          {
            field: "poolStatus",
            oldValue: previousPoolStatus,
            newValue: "open",
          },
        ],
        session,
      });

      return { strategy, pool };
    });

    res.status(200).json({
      status: "success",
      message: "Investment strategy activated successfully.",
      data: result,
    });
  } catch (error) {
    throw normalizeError(error);
  }
});

/* =====================================================
   PAUSE STRATEGY

   Pausing stops new subscriptions.
   It does not automatically liquidate positions.
===================================================== */

exports.pauseStrategy = catchAsync(async (req, res) => {
  validateAdmin(req);

  try {
    const result = await runTransaction(async (session) => {
      const strategy = await Strategy.findById(
        req.params.id
      ).session(session);

      if (!strategy) {
        throw new AppError("Strategy not found.", 404);
      }

      if (strategy.status !== "active") {
        throw new AppError(
          "Only active strategies can be paused.",
          409
        );
      }

      const pool = await StrategyPool.findOne({
        strategy: strategy._id,
      }).session(session);

      if (!pool) {
        throw new AppError(
          "The strategy pool could not be found.",
          404
        );
      }

      const previousPoolStatus = pool.status;

      strategy.status = "paused";
      strategy.updatedBy = req.user._id;

      pool.status = "paused";
      pool.updatedBy = req.user._id;

      await strategy.save({ session });
      await pool.save({ session });

      await logAdminActivity({
        req,
        action: "pause_strategy",
        resourceType: "strategy",
        resourceId: strategy._id,
        description: `Paused investment strategy: ${strategy.name}.`,
        changes: [
          {
            field: "status",
            oldValue: "active",
            newValue: "paused",
          },
          {
            field: "poolStatus",
            oldValue: previousPoolStatus,
            newValue: "paused",
          },
        ],
        session,
      });

      return { strategy, pool };
    });

    res.status(200).json({
      status: "success",
      message: "Investment strategy paused successfully.",
      data: result,
    });
  } catch (error) {
    throw normalizeError(error);
  }
});

/* =====================================================
   CLOSE STRATEGY

   Closing permanently stops new subscriptions.

   The pool enters closing status. It is not
   automatically liquidated or marked closed.
===================================================== */

exports.closeStrategy = catchAsync(async (req, res) => {
  validateAdmin(req);

  try {
    const result = await runTransaction(async (session) => {
      const strategy = await Strategy.findById(
        req.params.id
      ).session(session);

      if (!strategy) {
        throw new AppError("Strategy not found.", 404);
      }

      if (strategy.status === "closed") {
        throw new AppError(
          "This strategy is already closed.",
          409
        );
      }

      const pool = await StrategyPool.findOne({
        strategy: strategy._id,
      }).session(session);

      if (!pool) {
        throw new AppError(
          "The strategy pool could not be found.",
          404
        );
      }

      const previousStatus = strategy.status;
      const previousPoolStatus = pool.status;

      strategy.status = "closed";
      strategy.updatedBy = req.user._id;

      pool.status = "closing";
      pool.updatedBy = req.user._id;

      await strategy.save({ session });
      await pool.save({ session });

      await logAdminActivity({
        req,
        action: "close_strategy",
        resourceType: "strategy",
        resourceId: strategy._id,
        description: `Closed investment strategy: ${strategy.name}.`,
        changes: [
          {
            field: "status",
            oldValue: previousStatus,
            newValue: "closed",
          },
          {
            field: "poolStatus",
            oldValue: previousPoolStatus,
            newValue: "closing",
          },
        ],
        session,
      });

      return { strategy, pool };
    });

    res.status(200).json({
      status: "success",
      message:
        "Strategy closed to new subscriptions. Its pool remains in closing status pending settlement.",
      data: result,
    });
  } catch (error) {
    throw normalizeError(error);
  }
});

/* =====================================================
   FEATURE STRATEGY
===================================================== */

exports.featureStrategy = catchAsync(async (req, res) => {
  validateAdmin(req);

  try {
    const strategy = await runTransaction(async (session) => {
      const currentStrategy = await Strategy.findById(
        req.params.id
      ).session(session);

      if (!currentStrategy) {
        throw new AppError("Strategy not found.", 404);
      }

      if (currentStrategy.isFeatured) {
        throw new AppError(
          "This strategy is already featured.",
          409
        );
      }

      currentStrategy.isFeatured = true;
      currentStrategy.updatedBy = req.user._id;

      await currentStrategy.save({ session });

      await logAdminActivity({
        req,
        action: "feature_strategy",
        resourceType: "strategy",
        resourceId: currentStrategy._id,
        description: `Featured investment strategy: ${currentStrategy.name}.`,
        changes: [
          {
            field: "isFeatured",
            oldValue: false,
            newValue: true,
          },
        ],
        session,
      });

      return currentStrategy;
    });

    res.status(200).json({
      status: "success",
      message: "Strategy featured successfully.",
      data: {
        strategy,
      },
    });
  } catch (error) {
    throw normalizeError(error);
  }
});

/* =====================================================
   UNFEATURE STRATEGY
===================================================== */

exports.unfeatureStrategy = catchAsync(async (req, res) => {
  validateAdmin(req);

  try {
    const strategy = await runTransaction(async (session) => {
      const currentStrategy = await Strategy.findById(
        req.params.id
      ).session(session);

      if (!currentStrategy) {
        throw new AppError("Strategy not found.", 404);
      }

      if (!currentStrategy.isFeatured) {
        throw new AppError(
          "This strategy is not currently featured.",
          409
        );
      }

      currentStrategy.isFeatured = false;
      currentStrategy.updatedBy = req.user._id;

      await currentStrategy.save({ session });

      await logAdminActivity({
        req,
        action: "unfeature_strategy",
        resourceType: "strategy",
        resourceId: currentStrategy._id,
        description: `Removed featured status from strategy: ${currentStrategy.name}.`,
        changes: [
          {
            field: "isFeatured",
            oldValue: true,
            newValue: false,
          },
        ],
        session,
      });

      return currentStrategy;
    });

    res.status(200).json({
      status: "success",
      message: "Strategy removed from featured list.",
      data: {
        strategy,
      },
    });
  } catch (error) {
    throw normalizeError(error);
  }
});
