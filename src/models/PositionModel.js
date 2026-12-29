const mongoose = require("mongoose");

/* =====================================================
   HELPERS
===================================================== */

const isValidNonNegative = (value) => {
  if (value === undefined || value === null) return true;

  const number = Number(value.toString());

  return Number.isFinite(number) && number >= 0;
};

const isValidPositive = (value) => {
  if (value === undefined || value === null) return false;

  const number = Number(value.toString());

  return Number.isFinite(number) && number > 0;
};

const decimalZero = () =>
  mongoose.Types.Decimal128.fromString("0.00");

/* =====================================================
   POSITION SCHEMA
===================================================== */

const positionSchema = new mongoose.Schema(
  {
    strategy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Strategy",
      required: true,
      index: true,
    },

    pool: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "StrategyPool",
      required: true,
      index: true,
    },

    assetType: {
      type: String,
      enum: [
        "stock",
        "etf",
        "forex",
        "crypto",
        "bond",
        "commodity",
        "other",
      ],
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

    currency: {
      type: String,
      enum: ["USD"],
      default: "USD",
      required: true,
    },

    quantity: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      default: decimalZero,
      validate: {
        validator: isValidNonNegative,
        message: "Quantity cannot be negative",
      },
    },

    averageEntryPrice: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      default: decimalZero,
      validate: {
        validator: isValidNonNegative,
        message: "Average entry price cannot be negative",
      },
    },

    costBasis: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      default: decimalZero,
      validate: {
        validator: isValidNonNegative,
        message: "Cost basis cannot be negative",
      },
    },

    currentMarketPrice: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      default: decimalZero,
      validate: {
        validator: isValidNonNegative,
        message: "Market price cannot be negative",
      },
    },

    marketValue: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      default: decimalZero,
      validate: {
        validator: isValidNonNegative,
        message: "Market value cannot be negative",
      },
    },

    unrealizedProfitLoss: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      default: decimalZero,
      validate: {
        validator: function (value) {
          if (value === undefined || value === null) return false;

          return Number.isFinite(Number(value.toString()));
        },
        message: "Unrealized profit or loss must be a valid number",
      },
    },

    status: {
      type: String,
      enum: ["open", "closed"],
      default: "open",
      index: true,
    },

    firstOpenedAt: {
      type: Date,
      default: Date.now,
    },

    lastTradeAt: {
      type: Date,
      default: null,
    },

    lastValuationAt: {
      type: Date,
      default: null,
    },

    closedAt: {
      type: Date,
      default: null,
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

/* =====================================================
   INDEXES
===================================================== */

// One position per asset per strategy pool.
positionSchema.index(
  { pool: 1, symbol: 1, currency: 1 },
  { unique: true }
);

positionSchema.index({ strategy: 1, status: 1 });
positionSchema.index({ pool: 1, status: 1 });
positionSchema.index({ symbol: 1, updatedAt: -1 });

/* =====================================================
   MODEL
===================================================== */

module.exports = mongoose.model("Position", positionSchema);
