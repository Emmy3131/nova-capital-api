const mongoose = require("mongoose");
const crypto = require("crypto");

const Strategy = require("../models/StrategyModel");
const StrategyPool = require("../models/StrategyPoolModel");
const Trade = require("../models/TradeModel");
const Position = require("../models/PositionModel");
const PoolTransaction = require("../models/PoolTransactionModel");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");
const logAdminActivity = require("../utils/adminActivityLogger");

const MONEY_SCALE = 100n;
const QUANTITY_SCALE = 100000000n;
const PRICE_SCALE = 100000000n;
const GROSS_DIVISOR = 100000000000000n;
const AVERAGE_PRICE_NUMERATOR = 100000000000000n;

const generateReference = (prefix) =>
  `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

const toScaledInteger = (value, scaleDigits, fieldName) => {
  const input = String(value ?? "").trim();

  if (!/^-?\d+(\.\d+)?$/.test(input)) {
    throw new AppError(`${fieldName} must be a valid number.`, 400);
  }

  const negative = input.startsWith("-");
  const unsigned = negative ? input.slice(1) : input;
  const [whole, fraction = ""] = unsigned.split(".");

  if (fraction.length > scaleDigits) {
    throw new AppError(
      `${fieldName} cannot have more than ${scaleDigits} decimal places.`,
      400,
    );
  }

  const paddedFraction = fraction.padEnd(scaleDigits, "0");

  const scale = 10n ** BigInt(scaleDigits);

  const result = BigInt(whole) * scale + BigInt(paddedFraction || "0");

  return negative ? -result : result;
};

const toMoneyCents = (value, fieldName = "Amount") => {
  const cents = toScaledInteger(value, 2, fieldName);

  if (cents < 0n) {
    throw new AppError(`${fieldName} cannot be negative.`, 400);
  }

  return cents;
};

const toQuantity = (value, fieldName = "Quantity") => {
  const quantity = toScaledInteger(value, 8, fieldName);

  if (quantity <= 0n) {
    throw new AppError(`${fieldName} must be greater than zero.`, 400);
  }

  return quantity;
};

const toPrice = (value, fieldName = "Execution price") => {
  const price = toScaledInteger(value, 8, fieldName);

  if (price <= 0n) {
    throw new AppError(`${fieldName} must be greater than zero.`, 400);
  }

  return price;
};

const formatScaled = (value, decimalPlaces) => {
  const number = BigInt(value);
  const negative = number < 0n;
  const absolute = negative ? -number : number;
  const scale = 10n ** BigInt(decimalPlaces);

  const whole = absolute / scale;
  const fraction = (absolute % scale).toString().padStart(decimalPlaces, "0");

  return `${negative ? "-" : ""}${whole}.${fraction}`;
};

const moneyString = (cents) => formatScaled(cents, 2);

const quantityString = (quantity) => formatScaled(quantity, 8);

const priceString = (price) => formatScaled(price, 8);

const decimalToScaled = (value, decimalPlaces, fieldName) =>
  toScaledInteger(value.toString(), decimalPlaces, fieldName);

const roundProductToCents = (quantity, price) =>
  (quantity * price + GROSS_DIVISOR / 2n) / GROSS_DIVISOR;

const calculateAveragePrice = (costBasisCents, quantity) => {
  if (quantity <= 0n) return 0n;

  return (costBasisCents * AVERAGE_PRICE_NUMERATOR + quantity / 2n) / quantity;
};

const calculateMarketValue = (quantity, marketPrice) =>
  roundProductToCents(quantity, marketPrice);

const getPoolNAV = ({
  cashBalance,
  openPositionsMarketValue,
  otherAssets,
  liabilities,
  accruedManagementFees,
  accruedPerformanceFees,
}) =>
  cashBalance +
  openPositionsMarketValue +
  otherAssets -
  liabilities -
  accruedManagementFees -
  accruedPerformanceFees;

const getPositionSnapshot = (position) => {
  if (!position) return null;

  return {
    quantity: position.quantity.toString(),
    averageEntryPrice: position.averageEntryPrice.toString(),
    costBasis: position.costBasis.toString(),
    currentMarketPrice: position.currentMarketPrice.toString(),
    marketValue: position.marketValue.toString(),
    unrealizedProfitLoss: position.unrealizedProfitLoss.toString(),
    status: position.status,
    firstOpenedAt: position.firstOpenedAt,
    lastTradeAt: position.lastTradeAt,
    lastValuationAt: position.lastValuationAt,
    closedAt: position.closedAt,
    createdBy: position.createdBy,
    assetType: position.assetType,
    assetName: position.assetName,
  };
};

const restorePositionSnapshot = async ({
  snapshot,
  trade,
  session,
  adminId,
}) => {
  const existingPosition = await Position.findOne({
    pool: trade.pool,
    symbol: trade.symbol,
    currency: trade.currency,
  }).session(session);

  if (!snapshot) {
    if (existingPosition) {
      await Position.deleteOne({ _id: existingPosition._id }, { session });
    }

    return;
  }

  const positionData = {
  strategy: trade.strategy,
  pool: trade.pool,
  assetType: snapshot.assetType,
  symbol: trade.symbol,
  assetName: snapshot.assetName,
  currency: trade.currency,
  quantity: snapshot.quantity,
  averageEntryPrice: snapshot.averageEntryPrice,
  costBasis: snapshot.costBasis,
  currentMarketPrice: snapshot.currentMarketPrice,
  marketValue: snapshot.marketValue,
  unrealizedProfitLoss: snapshot.unrealizedProfitLoss,
  status: snapshot.status,
  firstOpenedAt: snapshot.firstOpenedAt,
  lastTradeAt: snapshot.lastTradeAt,
  lastValuationAt: snapshot.lastValuationAt,
  closedAt: snapshot.closedAt,
  updatedBy: adminId,
  createdBy: snapshot.createdBy,
};

  if (existingPosition) {
    Object.assign(existingPosition, positionData);
    await existingPosition.save({ session });
  } else {
    await Position.create([positionData], { session });
  }
};

const getPoolPositionTotals = async (poolId, session) => {
  const positions = await Position.find({
    pool: poolId,
    status: "open",
    currency: "USD",
  }).session(session);

  let marketValue = 0n;
  let unrealizedProfitLoss = 0n;

  for (const position of positions) {
    marketValue += decimalToScaled(
      position.marketValue,
      2,
      "Position market value",
    );

    unrealizedProfitLoss += decimalToScaled(
      position.unrealizedProfitLoss,
      2,
      "Position unrealized profit/loss",
    );
  }

  return {
    marketValue,
    unrealizedProfitLoss,
  };
};

const updatePoolAfterTrade = async ({
  pool,
  session,
  cashBalance,
  realizedProfitLoss,
  adminId,
}) => {
  const positionTotals = await getPoolPositionTotals(pool._id, session);

  const otherAssets = decimalToScaled(pool.otherAssets, 2, "Other assets");

  const liabilities = decimalToScaled(pool.liabilities, 2, "Liabilities");

  const accruedManagementFees = decimalToScaled(
    pool.accruedManagementFees,
    2,
    "Accrued management fees",
  );

  const accruedPerformanceFees = decimalToScaled(
    pool.accruedPerformanceFees,
    2,
    "Accrued performance fees",
  );

  const nav = getPoolNAV({
    cashBalance,
    openPositionsMarketValue: positionTotals.marketValue,
    otherAssets,
    liabilities,
    accruedManagementFees,
    accruedPerformanceFees,
  });

  if (nav < 0n) {
    throw new AppError("This trade would result in a negative pool NAV.", 409);
  }

  pool.cashBalance = moneyString(cashBalance);
  pool.openPositionsMarketValue = moneyString(positionTotals.marketValue);
  pool.realizedProfitLoss = moneyString(realizedProfitLoss);
  pool.unrealizedProfitLoss = moneyString(positionTotals.unrealizedProfitLoss);
  pool.netAssetValue = moneyString(nav);

  // A trade changes the pool's accounting.
  // Require a fresh administrator valuation before new subscriptions.
  pool.lastValuationAt = null;
  pool.updatedBy = adminId;

  await pool.save({ session });

  return {
    cashBalance,
    nav,
    positionTotals,
  };
};

/* =========================================
   CREATE DRAFT TRADE
========================================= */

exports.createTrade = catchAsync(async (req, res, next) => {
  const {
    strategyId,
    poolId,
    assetType,
    symbol,
    assetName,
    side,
    quantity,
    executionPrice,
    tradingFees = "0.00",
    otherCosts = "0.00",
    tradeDate,
    settlementDate,
    notes,
  } = req.body;

  if (
    !strategyId ||
    !poolId ||
    !assetType ||
    !symbol ||
    !assetName ||
    !side ||
    !quantity ||
    !executionPrice ||
    !tradeDate
  ) {
    return next(new AppError("Please provide all required trade fields.", 400));
  }

  if (!mongoose.isValidObjectId(strategyId)) {
    return next(new AppError("Invalid strategy ID.", 400));
  }

  if (!mongoose.isValidObjectId(poolId)) {
    return next(new AppError("Invalid strategy pool ID.", 400));
  }

  if (!["buy", "sell"].includes(side)) {
    return next(new AppError("Trade side must be buy or sell.", 400));
  }

  const normalizedSymbol = String(symbol).trim().toUpperCase();

  if (!normalizedSymbol) {
    return next(new AppError("A valid asset symbol is required.", 400));
  }

  const quantityScaled = toQuantity(quantity);
  const priceScaled = toPrice(executionPrice);
  const feesCents = toMoneyCents(tradingFees, "Trading fees");
  const costsCents = toMoneyCents(otherCosts, "Other costs");

  const parsedTradeDate = new Date(tradeDate);

  if (Number.isNaN(parsedTradeDate.getTime())) {
    return next(new AppError("Invalid trade date.", 400));
  }

  let parsedSettlementDate = null;

  if (settlementDate) {
    parsedSettlementDate = new Date(settlementDate);

    if (Number.isNaN(parsedSettlementDate.getTime())) {
      return next(new AppError("Invalid settlement date.", 400));
    }

    if (parsedSettlementDate < parsedTradeDate) {
      return next(
        new AppError(
          "Settlement date cannot be earlier than the trade date.",
          400,
        ),
      );
    }
  }

  const [strategy, pool] = await Promise.all([
    Strategy.findById(strategyId),
    StrategyPool.findById(poolId),
  ]);

  if (!strategy) {
    return next(new AppError("Strategy not found.", 404));
  }

  if (!pool) {
    return next(new AppError("Strategy pool not found.", 404));
  }

  if (String(pool.strategy) !== String(strategy._id)) {
    return next(
      new AppError("The selected pool does not belong to this strategy.", 400),
    );
  }

  if (strategy.currency !== "USD" || pool.currency !== "USD") {
    return next(new AppError("Only USD trades are supported.", 400));
  }

  const allowedAssetTypes = [
    "stock",
    "etf",
    "forex",
    "crypto",
    "bond",
    "commodity",
    "other",
  ];

  if (!allowedAssetTypes.includes(assetType)) {
    return next(new AppError("Invalid asset type.", 400));
  }

  const grossCents = roundProductToCents(quantityScaled, priceScaled);

  const trade = await Trade.create({
    tradeCode: generateReference("NC-TRD"),
    reference: generateReference("NC-TRADE"),
    strategy: strategy._id,
    pool: pool._id,
    currency: "USD",
    assetType,
    symbol: normalizedSymbol,
    assetName: String(assetName).trim(),
    side,
    quantity: quantityString(quantityScaled),
    executionPrice: priceString(priceScaled),
    grossAmount: moneyString(grossCents),
    tradingFees: moneyString(feesCents),
    otherCosts: moneyString(costsCents),
    netCashMovement: "0.00",
    tradeDate: parsedTradeDate,
    settlementDate: parsedSettlementDate,
    status: "draft",
    createdBy: req.user._id,
    notes: notes ? String(notes).trim() : "",
  });

  await logAdminActivity({
    req,
    action: "create_trade",
    resourceType: "strategy_pool",
    resourceId: pool._id,
    description: `Created draft ${side} trade ${trade.symbol}.`,
    changes: [],
  });

  res.status(201).json({
    status: "success",
    message: "Draft trade created successfully.",
    data: { trade },
  });
});

/* =========================================
   POST DRAFT TRADE
========================================= */

exports.postTrade = catchAsync(async (req, res, next) => {
  const { tradeId } = req.params;

  if (!mongoose.isValidObjectId(tradeId)) {
    return next(new AppError("Invalid trade ID.", 400));
  }

  const session = await mongoose.startSession();

  let postedTrade;

  try {
    await session.withTransaction(async () => {
      const trade = await Trade.findById(tradeId).session(session);

      if (!trade) {
        throw new AppError("Trade not found.", 404);
      }

      if (trade.status !== "draft") {
        throw new AppError("Only draft trades can be posted.", 409);
      }

      const strategy = await Strategy.findById(trade.strategy).session(session);

      const pool = await StrategyPool.findById(trade.pool).session(session);

      if (!strategy || !pool) {
        throw new AppError(
          "The strategy or strategy pool no longer exists.",
          404,
        );
      }

      if (strategy.status !== "active") {
        throw new AppError(
          "The strategy must be active before posting trades.",
          409,
        );
      }

      if (pool.status !== "open") {
        throw new AppError(
          "The strategy pool must be open before posting trades.",
          409,
        );
      }

      const quantity = decimalToScaled(trade.quantity, 8, "Trade quantity");

      const executionPrice = decimalToScaled(
        trade.executionPrice,
        8,
        "Execution price",
      );

      const grossCents = roundProductToCents(quantity, executionPrice);

      const feesCents = decimalToScaled(trade.tradingFees, 2, "Trading fees");

      const costsCents = decimalToScaled(trade.otherCosts, 2, "Other costs");

      const totalCosts = feesCents + costsCents;

      const cashBefore = decimalToScaled(
        pool.cashBalance,
        2,
        "Pool cash balance",
      );

      let cashAfter;
      let realizedProfitLoss = decimalToScaled(
        pool.realizedProfitLoss,
        2,
        "Realized profit/loss",
      );

      let realizedProfitLossChange = 0n;

      const position = await Position.findOne({
        pool: pool._id,
        symbol: trade.symbol,
        currency: trade.currency,
      }).session(session);

      if (position && position.assetType !== trade.assetType) {
        throw new AppError(
          "The asset type does not match the existing position for this symbol.",
          409,
        );
      }

      const snapshot = getPositionSnapshot(position);

      if (trade.side === "buy") {
        const totalDebit = grossCents + totalCosts;

        if (cashBefore < totalDebit) {
          throw new AppError(
            "The strategy pool does not have enough cash for this purchase.",
            409,
          );
        }

        cashAfter = cashBefore - totalDebit;

        const oldQuantity = position
          ? decimalToScaled(position.quantity, 8, "Position quantity")
          : 0n;

        const oldCostBasis = position
          ? decimalToScaled(position.costBasis, 2, "Position cost basis")
          : 0n;

        const newQuantity = oldQuantity + quantity;
        const newCostBasis = oldCostBasis + grossCents;

        const averagePrice = calculateAveragePrice(newCostBasis, newQuantity);

        const marketValue = calculateMarketValue(newQuantity, executionPrice);

        const unrealizedProfitLoss = marketValue - newCostBasis;

        const positionData = {
          strategy: strategy._id,
          pool: pool._id,
          assetType: trade.assetType,
          symbol: trade.symbol,
          assetName: trade.assetName,
          currency: "USD",
          quantity: quantityString(newQuantity),
          averageEntryPrice: priceString(averagePrice),
          costBasis: moneyString(newCostBasis),
          currentMarketPrice: priceString(executionPrice),
          marketValue: moneyString(marketValue),
          unrealizedProfitLoss: moneyString(unrealizedProfitLoss),
          status: "open",
          firstOpenedAt: position?.firstOpenedAt || trade.tradeDate,
          lastTradeAt: trade.tradeDate,
          lastValuationAt: null,
          closedAt: null,
          createdBy: position?.createdBy || req.user._id,
          updatedBy: req.user._id,
        };

        if (position) {
          Object.assign(position, positionData);
          await position.save({ session });
        } else {
          await Position.create([positionData], { session });
        }

        // Purchase costs are recognized as realized expenses.
        realizedProfitLossChange = -totalCosts;
        realizedProfitLoss += realizedProfitLossChange;
      } else {
        if (!position || position.status !== "open") {
          throw new AppError(
            `There is no open ${trade.symbol} position to sell.`,
            409,
          );
        }

        const oldQuantity = decimalToScaled(
          position.quantity,
          8,
          "Position quantity",
        );

        const oldCostBasis = decimalToScaled(
          position.costBasis,
          2,
          "Position cost basis",
        );

        if (quantity > oldQuantity) {
          throw new AppError(
            "The sell quantity exceeds the available position.",
            409,
          );
        }

        if (grossCents <= totalCosts) {
          throw new AppError(
            "Sale proceeds must be greater than trading fees and other costs.",
            400,
          );
        }

        const allocatedCostBasis =
          quantity === oldQuantity
            ? oldCostBasis
            : (oldCostBasis * quantity) / oldQuantity;

        const newQuantity = oldQuantity - quantity;
        const newCostBasis = oldCostBasis - allocatedCostBasis;

        const netProceeds = grossCents - totalCosts;

        cashAfter = cashBefore + netProceeds;

        realizedProfitLossChange = netProceeds - allocatedCostBasis;

        realizedProfitLoss += realizedProfitLossChange;

        if (newQuantity === 0n) {
          position.quantity = "0.00000000";
          position.costBasis = "0.00";
          position.marketValue = "0.00";
          position.unrealizedProfitLoss = "0.00";
          position.currentMarketPrice = priceString(executionPrice);
          position.status = "closed";
          position.lastTradeAt = trade.tradeDate;
          position.lastValuationAt = null;
          position.closedAt = new Date();
          position.updatedBy = req.user._id;

          await position.save({ session });
        } else {
          const marketValue = calculateMarketValue(newQuantity, executionPrice);

          position.quantity = quantityString(newQuantity);
          position.costBasis = moneyString(newCostBasis);
          position.currentMarketPrice = priceString(executionPrice);
          position.marketValue = moneyString(marketValue);
          position.unrealizedProfitLoss = moneyString(
            marketValue - newCostBasis,
          );
          position.averageEntryPrice = priceString(
            calculateAveragePrice(newCostBasis, newQuantity),
          );
          position.lastTradeAt = trade.tradeDate;
          position.lastValuationAt = null;
          position.updatedBy = req.user._id;

          await position.save({ session });
        }
      }

      const updatedPool = await updatePoolAfterTrade({
        pool,
        session,
        cashBalance: cashAfter,
        realizedProfitLoss,
        adminId: req.user._id,
      });

      const netCashMovement =
        trade.side === "buy"
          ? -(grossCents + totalCosts)
          : grossCents - totalCosts;

      trade.grossAmount = moneyString(grossCents);
      trade.netCashMovement = moneyString(netCashMovement);
      trade.accountingSnapshot = {
        positionBefore: snapshot,
        realizedProfitLossChange: moneyString(realizedProfitLossChange),
      };
      trade.realizedProfitLossChange = moneyString(realizedProfitLossChange);
      trade.status = "posted";
      trade.postedBy = req.user._id;
      trade.postedAt = new Date();

      await trade.save({ session });

      const poolTransaction = await PoolTransaction.create(
        [
          {
            transactionCode: generateReference("NC-POOL-TRX"),
            reference: generateReference("NC-POOL"),
            pool: pool._id,
            strategy: strategy._id,
            trade: trade._id,
            currency: "USD",
            transactionType: trade.side === "buy" ? "trade_buy" : "trade_sell",
            direction: netCashMovement < 0n ? "debit" : "credit",
            amount: moneyString(
              netCashMovement < 0n ? -netCashMovement : netCashMovement,
            ),
            balanceBefore: moneyString(cashBefore),
            balanceAfter: moneyString(cashAfter),
            description: `${trade.side.toUpperCase()} ${trade.quantity.toString()} ${trade.symbol}`,
            status: "posted",
            transactionDate: trade.tradeDate,
            postedAt: new Date(),
            postedBy: req.user._id,
            createdBy: req.user._id,
          },
        ],
        { session },
      );

      trade.poolTransaction = poolTransaction[0]._id;
      await trade.save({ session });

      await logAdminActivity({
        req,
        action: "post_trade",
        resourceType: "strategy_pool",
        resourceId: pool._id,
        description: `Posted ${trade.side} trade ${trade.symbol}.`,
        changes: [],
        session,
      });

      postedTrade = trade;
    });
  } finally {
    await session.endSession();
  }

  res.status(200).json({
    status: "success",
    message:
      "Trade posted successfully. The pool now requires a fresh valuation.",
    data: { trade: postedTrade },
  });
});

/* =========================================
   REVERSE LATEST POSTED TRADE
========================================= */

exports.reverseTrade = catchAsync(async (req, res, next) => {
  const { tradeId } = req.params;
  const { reason } = req.body;

  if (!mongoose.isValidObjectId(tradeId)) {
    return next(new AppError("Invalid trade ID.", 400));
  }

  if (!reason || !String(reason).trim()) {
    return next(new AppError("A reversal reason is required.", 400));
  }

  const session = await mongoose.startSession();

  let reversedTrade;

  try {
    await session.withTransaction(async () => {
      const trade = await Trade.findById(tradeId).session(session);

      if (!trade) {
        throw new AppError("Trade not found.", 404);
      }

      if (trade.status !== "posted") {
        throw new AppError("Only posted trades can be reversed.", 409);
      }

      // A trade can only be reversed if it is the latest posted
      // trade for that pool and symbol.
      const latestTrade = await Trade.findOne({
        pool: trade.pool,
        symbol: trade.symbol,
        status: "posted",
      })
        .sort({ postedAt: -1, createdAt: -1 })
        .session(session);

      if (!latestTrade || String(latestTrade._id) !== String(trade._id)) {
        throw new AppError(
          "This trade cannot be reversed because a later trade exists for this asset. Reverse later trades first.",
          409,
        );
      }

      if (!trade.accountingSnapshot) {
        throw new AppError(
          "This trade has no accounting snapshot and cannot be safely reversed.",
          409,
        );
      }

      const pool = await StrategyPool.findById(trade.pool).session(session);

      if (!pool) {
        throw new AppError("Strategy pool not found.", 404);
      }

      const cashBefore = decimalToScaled(
        pool.cashBalance,
        2,
        "Pool cash balance",
      );

      const netCashMovement = decimalToScaled(
        trade.netCashMovement,
        2,
        "Trade net cash movement",
      );

      // Undo the original signed cash movement.
      const cashAfter = cashBefore - netCashMovement;

      if (cashAfter < 0n) {
        throw new AppError(
          "The reversal would create a negative pool cash balance.",
          409,
        );
      }

      const position = await Position.findOne({
        pool: trade.pool,
        symbol: trade.symbol,
        currency: trade.currency,
      }).session(session);

      // Prevent reversal from overwriting a newer position valuation.
      if (
        position &&
        position.lastValuationAt &&
        trade.postedAt &&
        position.lastValuationAt > trade.postedAt
      ) {
        throw new AppError(
          "This trade cannot be reversed because the position was valued after the trade was posted. Use a corrective trade instead.",
          409,
        );
      }

      await restorePositionSnapshot({
        snapshot: trade.accountingSnapshot.positionBefore,
        trade,
        session,
        adminId: req.user._id,
      });

      const realizedProfitLoss = decimalToScaled(
        pool.realizedProfitLoss,
        2,
        "Realized profit/loss",
      );

      const realizedProfitLossChange = decimalToScaled(
        trade.realizedProfitLossChange,
        2,
        "Trade realized profit/loss change",
      );

      const restoredRealizedProfitLoss =
        realizedProfitLoss - realizedProfitLossChange;

      await updatePoolAfterTrade({
        pool,
        session,
        cashBalance: cashAfter,
        realizedProfitLoss: restoredRealizedProfitLoss,
        adminId: req.user._id,
      });

      const originalPoolTransaction = trade.poolTransaction
        ? await PoolTransaction.findById(trade.poolTransaction).session(session)
        : null;

      let reversalTransaction = null;

      if (originalPoolTransaction) {
        const reversedDirection =
          originalPoolTransaction.direction === "debit" ? "credit" : "debit";

        const reversedType =
          originalPoolTransaction.transactionType === "trade_buy"
            ? "trade_sell"
            : "trade_buy";

        const amount =
          netCashMovement < 0n ? -netCashMovement : netCashMovement;

        const reversalRows = await PoolTransaction.create(
          [
            {
              transactionCode: generateReference("NC-POOL-REV"),
              reference: generateReference("NC-POOL-REV"),
              pool: trade.pool,
              strategy: trade.strategy,
              trade: trade._id,
              currency: trade.currency,
              transactionType: reversedType,
              direction: reversedDirection,
              amount: moneyString(amount),
              balanceBefore: moneyString(cashBefore),
              balanceAfter: moneyString(cashAfter),
              description: `Reversal of trade ${trade.tradeCode}: ${String(reason).trim()}`,
              status: "posted",
              transactionDate: new Date(),
              postedAt: new Date(),
              postedBy: req.user._id,
              reversalOf: originalPoolTransaction._id,
              createdBy: req.user._id,
              notes: String(reason).trim(),
            },
          ],
          { session },
        );

        reversalTransaction = reversalRows[0];

        originalPoolTransaction.status = "reversed";
        originalPoolTransaction.reversedByTransaction = reversalTransaction._id;
        originalPoolTransaction.reversalReason = String(reason).trim();

        await originalPoolTransaction.save({ session });
      }

      trade.status = "reversed";
      trade.reversedBy = req.user._id;
      trade.reversedAt = new Date();
      trade.reversalReason = String(reason).trim();

      await trade.save({ session });

      await logAdminActivity({
        req,
        action: "reverse_trade",
        resourceType: "strategy_pool",
        resourceId: pool._id,
        description: `Reversed trade ${trade.tradeCode}: ${String(reason).trim()}`,
        changes: [],
        session,
      });

      reversedTrade = trade;
    });
  } finally {
    await session.endSession();
  }

  res.status(200).json({
    status: "success",
    message:
      "Trade reversed successfully. The pool requires a fresh valuation.",
    data: { trade: reversedTrade },
  });
});

/* =========================================
   GET ALL TRADES
========================================= */

exports.getAllTrades = catchAsync(async (req, res, next) => {
  const {
    strategyId,
    poolId,
    status,
    side,
    symbol,
    page = 1,
    limit = 20,
  } = req.query;

  const currentPage = Math.max(parseInt(page, 10) || 1, 1);
  const pageSize = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);

  const filter = {};

  if (strategyId) {
    if (!mongoose.isValidObjectId(strategyId)) {
      return next(new AppError("Invalid strategy ID.", 400));
    }

    filter.strategy = strategyId;
  }

  if (poolId) {
    if (!mongoose.isValidObjectId(poolId)) {
      return next(new AppError("Invalid pool ID.", 400));
    }

    filter.pool = poolId;
  }

  if (status) {
    if (!["draft", "posted", "reversed"].includes(status)) {
      return next(new AppError("Invalid trade status.", 400));
    }

    filter.status = status;
  }

  if (side) {
    if (!["buy", "sell"].includes(side)) {
      return next(new AppError("Invalid trade side.", 400));
    }

    filter.side = side;
  }

  if (symbol) {
    filter.symbol = String(symbol).trim().toUpperCase();
  }

  const [trades, total] = await Promise.all([
    Trade.find(filter)
      .populate("strategy", "name strategyCode")
      .populate("pool", "status currency")
      .populate("createdBy", "name email")
      .populate("postedBy", "name email")
      .populate("reversedBy", "name email")
      .sort({ createdAt: -1 })
      .skip((currentPage - 1) * pageSize)
      .limit(pageSize),

    Trade.countDocuments(filter),
  ]);

  res.status(200).json({
    status: "success",
    results: trades.length,
    pagination: {
      total,
      page: currentPage,
      limit: pageSize,
      totalPages: Math.ceil(total / pageSize),
    },
    data: { trades },
  });
});

/* =========================================
   GET SINGLE TRADE
========================================= */

exports.getTrade = catchAsync(async (req, res, next) => {
  const { tradeId } = req.params;

  if (!mongoose.isValidObjectId(tradeId)) {
    return next(new AppError("Invalid trade ID.", 400));
  }

  const trade = await Trade.findById(tradeId)
    .populate("strategy", "name strategyCode")
    .populate("pool", "status currency cashBalance netAssetValue")
    .populate("createdBy", "name email")
    .populate("postedBy", "name email")
    .populate("reversedBy", "name email")
    .populate("poolTransaction");

  if (!trade) {
    return next(new AppError("Trade not found.", 404));
  }

  res.status(200).json({
    status: "success",
    data: { trade },
  });
});
