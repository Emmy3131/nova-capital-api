const mongoose = require("mongoose");

/* =====================================================
   HELPERS
===================================================== */

const isValidPositiveMoney = (value) => {
  if (value === undefined || value === null) return false;

  const amount = Number(value.toString());

  return Number.isFinite(amount) && amount > 0;
};

const decimalZero = () =>
  mongoose.Types.Decimal128.fromString("0.00");

/* =====================================================
   POOL TRANSACTION SCHEMA
===================================================== */

const poolTransactionSchema = new mongoose.Schema(
  {
    transactionCode: {
      type: String,
      required: [true, "Transaction code is required"],
      unique: true,
      uppercase: true,
      trim: true,
    },

    reference: {
      type: String,
      required: [true, "Transaction reference is required"],
      unique: true,
      trim: true,
    },

    pool: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "StrategyPool",
      required: true,
      index: true,
    },

    strategy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Strategy",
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
    },

    trade: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Trade",
      default: null,
    },

    currency: {
      type: String,
      enum: ["USD"],
      default: "USD",
      required: true,
    },

    transactionType: {
      type: String,
      enum: [
        "subscription",
        "redemption",
        "trade_buy",
        "trade_sell",
        "trading_fee",
        "management_fee",
        "performance_fee",
        "other_income",
        "other_expense",
        "cash_adjustment",
      ],
      required: [true, "Transaction type is required"],
      index: true,
    },

    direction: {
      type: String,
      enum: ["credit", "debit"],
      required: [true, "Transaction direction is required"],
    },

    amount: {
      type: mongoose.Schema.Types.Decimal128,
      required: [true, "Transaction amount is required"],
      validate: {
        validator: isValidPositiveMoney,
        message: "Transaction amount must be greater than zero",
      },
    },

    balanceBefore: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
    },

    balanceAfter: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
    },

    description: {
      type: String,
      required: [true, "Transaction description is required"],
      trim: true,
      maxlength: 500,
    },

    status: {
      type: String,
      enum: ["pending", "posted", "reversed"],
      default: "pending",
      index: true,
    },

    transactionDate: {
      type: Date,
      default: Date.now,
      index: true,
    },

    postedAt: {
      type: Date,
      default: null,
    },

    postedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    reversalOf: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PoolTransaction",
      default: null,
    },

    reversedByTransaction: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PoolTransaction",
      default: null,
    },

    reversalReason: {
      type: String,
      trim: true,
      maxlength: 500,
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

poolTransactionSchema.index({
  pool: 1,
  transactionDate: -1,
});

poolTransactionSchema.index({
  strategy: 1,
  transactionType: 1,
});

poolTransactionSchema.index({
  investor: 1,
  transactionDate: -1,
});

poolTransactionSchema.index({
  pool: 1,
  status: 1,
});

poolTransactionSchema.index({
  reversalOf: 1,
});

/* =====================================================
   MODEL
===================================================== */

module.exports = mongoose.model(
  "PoolTransaction",
  poolTransactionSchema
);
