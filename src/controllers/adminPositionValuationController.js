const mongoose = require("mongoose");

const StrategyPool = require("../models/StrategyPoolModel");
const Position = require("../models/PositionModel");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");
const logAdminActivity = require("../utils/adminActivityLogger");

/* =====================================================
   DECIMAL HELPERS
===================================================== */

const decimalToString = (value) => {
  if (value === undefined || value === null) return "0";
  return value.toString();
};

// Converts a money amount into integer cents.
const parseCents = (value, fieldName = "Amount") => {
  const text = decimalToString(value).trim();

  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    throw new AppError(
      `${fieldName} must be a valid non-negative amount with up to 2 decimal places.`,
      400,
    );
  }

  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
};

// Converts a price into an integer scaled to 8 decimal places.
const parsePrice = (value, fieldName = "Market price") => {
  const text = String(value).trim();

  if (!/^\d+(\.\d{1,8})?$/.test(text)) {
    throw new AppError(
      `${fieldName} must be a valid non-negative price with up to 8 decimal places.`,
      400,
    );
  }

  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * 100000000n + BigInt(fraction.padEnd(8, "0"));
};

// Converts a position quantity into an integer scaled to 8 decimals.
const parseQuantity = (value, fieldName = "Position quantity") => {
  const text = decimalToString(value).trim();

  if (!/^\d+(\.\d{1,8})?$/.test(text)) {
    throw new AppError(`${fieldName} is invalid.`, 409);
  }

  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * 100000000n + BigInt(fraction.padEnd(8, "0"));
};

// Converts scaled quantity × scaled price into cents.
// Rounds to the nearest cent.
const calculateMarketValueCents = (quantityScaled, priceScaled) => {
  const numerator = quantityScaled * priceScaled;
  const denominator = 100000000000000n;

  return (numerator + denominator / 2n) / denominator;
};

const formatCents = (cents) => {
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;

  const whole = absolute / 100n;
  const fraction = (absolute % 100n).toString().padStart(2, "0");

  return `${negative ? "-" : ""}${whole}.${fraction}`;
};

const toDecimal128 = (value) => {
  return mongoose.Types.Decimal128.fromString(value);
};

/* =====================================================
   RECORD POSITION MARKET VALUATIONS
===================================================== */

exports.recordPositionValuations = catchAsync(async (req, res, next) => {
  const { poolId } = req.params;
  const { positions } = req.body;

  if (!mongoose.Types.ObjectId.isValid(poolId)) {
    return next(new AppError("Invalid strategy pool ID.", 400));
  }

  if (!Array.isArray(positions) || positions.length === 0) {
    return next(
      new AppError(
        "Provide at least one position and its updated market price.",
        400,
      ),
    );
  }

  if (positions.length > 200) {
    return next(
      new AppError(
        "A maximum of 200 position valuations can be submitted at once.",
        400,
      ),
    );
  }

  const seenPositionIds = new Set();

  const normalizedUpdates = positions.map((item, index) => {
    if (!item || !mongoose.Types.ObjectId.isValid(item.positionId)) {
      throw new AppError(
        `Position ${index + 1} has an invalid position ID.`,
        400,
      );
    }

    const positionId = item.positionId.toString();

    if (seenPositionIds.has(positionId)) {
      throw new AppError("Duplicate position IDs are not allowed.", 400);
    }

    seenPositionIds.add(positionId);

    if (
      item.currentMarketPrice === undefined ||
      item.currentMarketPrice === null ||
      String(item.currentMarketPrice).trim() === ""
    ) {
      throw new AppError(
        `A market price is required for position ${positionId}.`,
        400,
      );
    }

    return {
      positionId,
      priceScaled: parsePrice(
        item.currentMarketPrice,
        `Market price for position ${positionId}`,
      ),
    };
  });

  const session = await mongoose.startSession();

  let responseData;

  try {
    await session.withTransaction(async () => {
      const pool = await StrategyPool.findById(poolId).session(session);

      if (!pool) {
        throw new AppError("Strategy pool not found.", 404);
      }

      if (!["open", "paused"].includes(pool.status)) {
        throw new AppError(
          "Position valuations can only be recorded for open or paused pools.",
          409,
        );
      }

      if (pool.currency !== "USD") {
        throw new AppError("Only USD strategy pools are supported.", 409);
      }

      const positionIds = normalizedUpdates.map((item) => item.positionId);

      const selectedPositions = await Position.find({
        _id: { $in: positionIds },
        pool: pool._id,
        status: "open",
      }).session(session);

      if (selectedPositions.length !== normalizedUpdates.length) {
        throw new AppError(
          "One or more positions do not belong to this pool, are closed, or could not be found.",
          404,
        );
      }

      const positionsById = new Map(
        selectedPositions.map((position) => [
          position._id.toString(),
          position,
        ]),
      );

      const updatedPositionSummaries = [];

      /* =========================================
         UPDATE EACH POSITION
      ========================================= */

      for (const update of normalizedUpdates) {
        const position = positionsById.get(update.positionId);

        if (position.currency !== "USD") {
          throw new AppError(
            `Position ${position.symbol} does not use USD.`,
            409,
          );
        }

        const quantityScaled = parseQuantity(
          position.quantity,
          `Quantity for ${position.symbol}`,
        );

        if (quantityScaled <= 0n) {
          throw new AppError(
            `Position ${position.symbol} has an invalid quantity.`,
            409,
          );
        }

        const costBasisCents = parseCents(
          position.costBasis,
          `Cost basis for ${position.symbol}`,
        );

        const marketValueCents = calculateMarketValueCents(
          quantityScaled,
          update.priceScaled,
        );

        const unrealizedProfitLossCents = marketValueCents - costBasisCents;

        const marketPriceString =
          (update.priceScaled / 100000000n).toString() +
          "." +
          (update.priceScaled % 100000000n).toString().padStart(8, "0");

        position.currentMarketPrice = toDecimal128(marketPriceString);

        position.marketValue = toDecimal128(formatCents(marketValueCents));

        position.unrealizedProfitLoss = toDecimal128(
          formatCents(unrealizedProfitLossCents),
        );

        position.lastValuationAt = new Date();
        position.updatedBy = req.user._id;

        await position.save({ session });

        updatedPositionSummaries.push({
          positionId: position._id,
          symbol: position.symbol,
          quantity: decimalToString(position.quantity),
          currentMarketPrice: marketPriceString,
          marketValue: formatCents(marketValueCents),
          unrealizedProfitLoss: formatCents(unrealizedProfitLossCents),
        });
      }

      /* =========================================
         RECOMPUTE ALL OPEN POSITION VALUES
      ========================================= */

      const allOpenPositions = await Position.find({
        pool: pool._id,
        status: "open",
      }).session(session);

      const openPositionsMarketValueCents = allOpenPositions.reduce(
        (total, position) => {
          return (
            total +
            parseCents(
              position.marketValue,
              `Market value for ${position.symbol}`,
            )
          );
        },
        0n,
      );

      const totalUnrealizedProfitLossCents = allOpenPositions.reduce(
        (total, position) => {
          const value = decimalToString(position.unrealizedProfitLoss);

          const negative = value.startsWith("-");
          const absolute = negative ? value.slice(1) : value;
          const cents = parseCents(
            absolute,
            `Unrealized profit/loss for ${position.symbol}`,
          );

          return total + (negative ? -cents : cents);
        },
        0n,
      );

      /* =========================================
         RECOMPUTE POOL NAV
      ========================================= */

      const cashBalanceCents = parseCents(
        pool.cashBalance,
        "Pool cash balance",
      );

      const otherAssetsCents = parseCents(
        pool.otherAssets,
        "Pool other assets",
      );

      const liabilitiesCents = parseCents(pool.liabilities, "Pool liabilities");

      const accruedManagementFeesCents = parseCents(
        pool.accruedManagementFees,
        "Accrued management fees",
      );

      const accruedPerformanceFeesCents = parseCents(
        pool.accruedPerformanceFees,
        "Accrued performance fees",
      );

      const netAssetValueCents =
        cashBalanceCents +
        openPositionsMarketValueCents +
        otherAssetsCents -
        liabilitiesCents -
        accruedManagementFeesCents -
        accruedPerformanceFeesCents;

      if (netAssetValueCents < 0n) {
        throw new AppError(
          "The updated position valuations would produce a negative pool NAV. Review the pool accounting before continuing.",
          409,
        );
      }

      const previousOpenPositionsMarketValue = decimalToString(
        pool.openPositionsMarketValue,
      );

      const previousUnrealizedProfitLoss = decimalToString(
        pool.unrealizedProfitLoss,
      );

      const previousNetAssetValue = decimalToString(pool.netAssetValue);

      pool.openPositionsMarketValue = toDecimal128(
        formatCents(openPositionsMarketValueCents),
      );

      pool.unrealizedProfitLoss = toDecimal128(
        formatCents(totalUnrealizedProfitLossCents),
      );

      pool.netAssetValue = toDecimal128(formatCents(netAssetValueCents));

      // A new pool NAV snapshot must be recorded after these price updates.
      // Do not change navPerUnit or valuationVersion here.
      pool.lastValuationAt = null;
      pool.updatedBy = req.user._id;

      await pool.save({ session });

      /* =========================================
         ADMIN AUDIT LOG
      ========================================= */

      await logAdminActivity({
        req,
        action: "update_position_valuation",
        resourceId: pool._id,
        resourceType: "strategy_pool",
        description: `Updated market valuations for ${updatedPositionSummaries.length} position(s) in strategy pool ${pool._id}. A fresh pool NAV valuation is required.`,
        changes: [
          {
            field: "openPositionsMarketValue",
            oldValue: previousOpenPositionsMarketValue,
            newValue: formatCents(openPositionsMarketValueCents),
          },
          {
            field: "unrealizedProfitLoss",
            oldValue: previousUnrealizedProfitLoss,
            newValue: formatCents(totalUnrealizedProfitLossCents),
          },
          {
            field: "netAssetValue",
            oldValue: previousNetAssetValue,
            newValue: formatCents(netAssetValueCents),
          },
          {
            field: "lastValuationAt",
            newValue: null,
          },
        ],
        session,
      });

      responseData = {
        poolId: pool._id,
        currency: pool.currency,
        positionsUpdated: updatedPositionSummaries.length,
        positions: updatedPositionSummaries,
        pool: {
          cashBalance: decimalToString(pool.cashBalance),
          openPositionsMarketValue: decimalToString(
            pool.openPositionsMarketValue,
          ),
          otherAssets: decimalToString(pool.otherAssets),
          liabilities: decimalToString(pool.liabilities),
          accruedManagementFees: decimalToString(pool.accruedManagementFees),
          accruedPerformanceFees: decimalToString(pool.accruedPerformanceFees),
          unrealizedProfitLoss: decimalToString(pool.unrealizedProfitLoss),
          netAssetValue: decimalToString(pool.netAssetValue),
          navPerUnit: decimalToString(pool.navPerUnit),
          lastValuationAt: pool.lastValuationAt,
          valuationVersion: pool.valuationVersion,
        },
        nextStep:
          "Record a fresh pool NAV valuation before allowing new subscriptions.",
      };
    });
  } finally {
    await session.endSession();
  }

  res.status(200).json({
    status: "success",
    message:
      "Position market valuations updated successfully. A fresh pool NAV valuation is now required.",
    data: responseData,
  });
});

/* =====================================================
   GET OPEN POSITIONS FOR A STRATEGY POOL
===================================================== */

exports.getPoolOpenPositions = catchAsync(async (req, res, next) => {
  const { poolId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(poolId)) {
    return next(new AppError("Invalid strategy pool ID.", 400));
  }

  const pool = await StrategyPool.findById(poolId).select(
    "poolCode strategy currency status cashBalance openPositionsMarketValue otherAssets liabilities accruedManagementFees accruedPerformanceFees unrealizedProfitLoss netAssetValue totalUnitsIssued navPerUnit lastValuationAt valuationVersion",
  );

  if (!pool) {
    return next(new AppError("Strategy pool not found.", 404));
  }

  const positions = await Position.find({
    pool: pool._id,
    status: "open",
  })
    .select(
      "assetType symbol assetName currency quantity averageEntryPrice costBasis currentMarketPrice marketValue unrealizedProfitLoss status firstOpenedAt lastTradeAt lastValuationAt",
    )
    .sort({ symbol: 1 })
    .lean();

  const decimalToString = (value) => {
    if (value === undefined || value === null) return "0";
    return value.toString();
  };

  res.status(200).json({
    status: "success",
    message: "Strategy pool positions retrieved successfully.",
    data: {
      pool: {
        id: pool._id,
        poolCode: pool.poolCode,
        strategy: pool.strategy,
        currency: pool.currency,
        status: pool.status,
        cashBalance: decimalToString(pool.cashBalance),
        openPositionsMarketValue: decimalToString(
          pool.openPositionsMarketValue,
        ),
        otherAssets: decimalToString(pool.otherAssets),
        liabilities: decimalToString(pool.liabilities),
        accruedManagementFees: decimalToString(pool.accruedManagementFees),
        accruedPerformanceFees: decimalToString(pool.accruedPerformanceFees),
        unrealizedProfitLoss: decimalToString(pool.unrealizedProfitLoss),
        netAssetValue: decimalToString(pool.netAssetValue),
        totalUnitsIssued: decimalToString(pool.totalUnitsIssued),
        navPerUnit: decimalToString(pool.navPerUnit),
        lastValuationAt: pool.lastValuationAt,
        valuationVersion: pool.valuationVersion,
      },
      positions: positions.map((position) => ({
        id: position._id,
        assetType: position.assetType,
        symbol: position.symbol,
        assetName: position.assetName,
        currency: position.currency,
        quantity: decimalToString(position.quantity),
        averageEntryPrice: decimalToString(position.averageEntryPrice),
        costBasis: decimalToString(position.costBasis),
        currentMarketPrice: decimalToString(position.currentMarketPrice),
        marketValue: decimalToString(position.marketValue),
        unrealizedProfitLoss: decimalToString(position.unrealizedProfitLoss),
        status: position.status,
        firstOpenedAt: position.firstOpenedAt,
        lastTradeAt: position.lastTradeAt,
        lastValuationAt: position.lastValuationAt,
      })),
      positionsCount: positions.length,
    },
  });
});
