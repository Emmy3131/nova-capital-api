const mongoose = require("mongoose");

/* =====================================================
   HELPERS
===================================================== */

const isValidMoney = (value) => {
  if (value === undefined || value === null) return true;

  const amount = Number(value.toString());

  return Number.isFinite(amount) && amount >= 0;
};

const decimalZero = () =>
  mongoose.Types.Decimal128.fromString("0.00");

/* =====================================================
   FEE SCHEMA
===================================================== */

const feeSchema = new mongoose.Schema(
  {
    feeCode: {
      type: String,
      required: [true, "Fee code is required"],
      unique: true,
      uppercase: true,
      trim: true,
    },

    reference: {
      type: String,
      required: [true, "Fee reference is required"],
      unique: true,
      trim: true,
    },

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

    investor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },

    investment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Investment",
      default: null,
      index: true,
    },

    currency: {
      type: String,
      enum: ["USD"],
      default: "USD",
      required: true,
    },

    feeType: {
      type: String,
      enum: ["management", "performance", "other"],
      required: [true, "Fee type is required"],
      index: true,
    },

    calculationMethod: {
      type: String,
      enum: [
        "percentage_of_assets",
        "high_water_mark",
        "fixed_amount",
        "manual",
      ],
      required: true,
    },

    feeRate: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },

    calculationBase: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      validate: {
        validator: isValidMoney,
        message: "Calculation base cannot be negative",
      },
    },

    highWaterMarkBefore: {
      type: mongoose.Schema.Types.Decimal128,
      default: null,
    },

    highWaterMarkAfter: {
      type: mongoose.Schema.Types.Decimal128,
      default: null,
    },

    profitAboveHighWaterMark: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      validate: {
        validator: isValidMoney,
        message: "Profit above high-water mark cannot be negative",
      },
    },

    feeAmount: {
      type: mongoose.Schema.Types.Decimal128,
      required: [true, "Fee amount is required"],
      validate: {
        validator: isValidMoney,
        message: "Fee amount cannot be negative",
      },
    },

    feePeriodStart: {
      type: Date,
      required: true,
    },

    feePeriodEnd: {
      type: Date,
      required: true,
    },

    calculatedAt: {
      type: Date,
      default: Date.now,
    },

    status: {
      type: String,
      enum: [
        "pending",
        "accrued",
        "paid",
        "waived",
        "reversed",
      ],
      default: "pending",
      index: true,
    },

    paidAt: {
      type: Date,
      default: null,
    },

    waivedAt: {
      type: Date,
      default: null,
    },

    reversedAt: {
      type: Date,
      default: null,
    },

    reversalReason: {
      type: String,
      trim: true,
      maxlength: 500,
    },

    poolTransaction: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PoolTransaction",
      default: null,
    },

    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    processedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    notes: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
  },
  {
    timestamps: true,
  }
);

/* =====================================================
   INDEXES
===================================================== */

feeSchema.index({
  pool: 1,
  feeType: 1,
  feePeriodEnd: -1,
});

feeSchema.index({
  investor: 1,
  feeType: 1,
  createdAt: -1,
});

feeSchema.index({
  investment: 1,
  feeType: 1,
});

feeSchema.index({
  status: 1,
  feePeriodEnd: 1,
});

/* =====================================================
   MODEL
===================================================== */

module.exports = mongoose.model("Fee", feeSchema);
