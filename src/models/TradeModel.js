const mongoose = require("mongoose");

/* =====================================================
   HELPERS
===================================================== */

const isValidMoney = (value) => {
  if (value === undefined || value === null) return true;

  const amount = Number(value.toString());

  return Number.isFinite(amount) && amount >= 0;
};

const isValidQuantity = (value) => {
  if (value === undefined || value === null) return false;

  const quantity = Number(value.toString());

  return Number.isFinite(quantity) && quantity > 0;
};

const isValidPrice = (value) => {
  if (value === undefined || value === null) return false;

  const price = Number(value.toString());

  return Number.isFinite(price) && price > 0;
};

const decimalZero = () => mongoose.Types.Decimal128.fromString("0.00");

/* =====================================================
   TRADE SCHEMA
===================================================== */

const tradeSchema = new mongoose.Schema(
  {
    tradeCode: {
      type: String,
      required: [true, "Trade code is required"],
      unique: true,
      uppercase: true,
      trim: true,
    },

    reference: {
      type: String,
      required: [true, "Trade reference is required"],
      unique: true,
      trim: true,
    },

    strategy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Strategy",
      required: [true, "Strategy is required"],
      index: true,
    },

    pool: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "StrategyPool",
      required: [true, "Strategy pool is required"],
      index: true,
    },

    currency: {
      type: String,
      enum: ["USD"],
      default: "USD",
      required: true,
    },

    assetType: {
      type: String,
      enum: ["stock", "etf", "forex", "crypto", "bond", "commodity", "other"],
      default: "stock",
      required: true,
    },

    symbol: {
      type: String,
      required: [true, "Asset symbol is required"],
      uppercase: true,
      trim: true,
      maxlength: 30,
    },

    assetName: {
      type: String,
      required: [true, "Asset name is required"],
      trim: true,
      maxlength: 150,
    },

    side: {
      type: String,
      enum: ["buy", "sell"],
      required: [true, "Trade side is required"],
      index: true,
    },

    quantity: {
      type: mongoose.Schema.Types.Decimal128,
      required: [true, "Trade quantity is required"],
      validate: {
        validator: isValidQuantity,
        message: "Quantity must be greater than zero",
      },
    },

    executionPrice: {
      type: mongoose.Schema.Types.Decimal128,
      required: [true, "Execution price is required"],
      validate: {
        validator: isValidPrice,
        message: "Execution price must be greater than zero",
      },
    },

    grossAmount: {
      type: mongoose.Schema.Types.Decimal128,
      required: [true, "Gross trade amount is required"],
      validate: {
        validator: isValidMoney,
        message: "Gross amount cannot be negative",
      },
    },

    tradingFees: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      validate: {
        validator: isValidMoney,
        message: "Trading fees cannot be negative",
      },
    },

    otherCosts: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      validate: {
        validator: isValidMoney,
        message: "Other costs cannot be negative",
      },
    },

    accountingSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    realizedProfitLossChange: {
      type: mongoose.Schema.Types.Decimal128,
      default: "0.00",
    },

    netCashMovement: {
      type: mongoose.Schema.Types.Decimal128,
      required: [true, "Net cash movement is required"],
      validate: {
        validator: function (value) {
          if (value === undefined || value === null) return false;

          return Number.isFinite(Number(value.toString()));
        },
        message: "Net cash movement must be a valid number",
      },
    },

    tradeDate: {
      type: Date,
      required: [true, "Trade execution date is required"],
      index: true,
    },

    settlementDate: {
      type: Date,
      default: null,
    },

    status: {
      type: String,
      enum: ["draft", "posted", "reversed"],
      default: "draft",
      index: true,
    },

    notes: {
      type: String,
      trim: true,
      maxlength: 1000,
    },

    reversalReason: {
      type: String,
      trim: true,
      maxlength: 500,
    },

    reversedAt: {
      type: Date,
      default: null,
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    postedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    postedAt: {
      type: Date,
      default: null,
    },

    reversedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    poolTransaction: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PoolTransaction",
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

/* =====================================================
   INDEXES
===================================================== */

tradeSchema.index({ pool: 1, tradeDate: -1 });
tradeSchema.index({ strategy: 1, status: 1 });
tradeSchema.index({ symbol: 1, tradeDate: -1 });
tradeSchema.index({ createdBy: 1, createdAt: -1 });

/* =====================================================
   MODEL
===================================================== */

module.exports = mongoose.model("Trade", tradeSchema);
