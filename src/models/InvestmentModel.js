const mongoose = require("mongoose");

/* =====================================================
   VALIDATION HELPERS
===================================================== */

const isValidMoney = (value) => {
  if (value === null || value === undefined) {
    return false;
  }

  return /^\d+(\.\d{1,2})?$/.test(value.toString());
};

const isValidUnits = (value) => {
  if (value === null || value === undefined) {
    return false;
  }

  return /^\d+(\.\d{1,8})?$/.test(value.toString());
};

const decimalZero = () => mongoose.Types.Decimal128.fromString("0.00");

const unitsZero = () => mongoose.Types.Decimal128.fromString("0.00000000");

const decimalOne = () => mongoose.Types.Decimal128.fromString("1.00000000");

/* =====================================================
   INVESTMENT SCHEMA

   One document represents one subscription lot.

   An investor can have multiple investment records
   under the same strategy.
===================================================== */

const investmentSchema = new mongoose.Schema(
  {
    /* =============================================
       INVESTMENT IDENTIFICATION
    ============================================= */

    investmentCode: {
      type: String,
      required: [true, "Investment code is required."],
      unique: true,
      trim: true,
      uppercase: true,
      maxlength: 50,
    },

    reference: {
      type: String,
      required: [true, "Investment reference is required."],
      unique: true,
      trim: true,
      maxlength: 100,
    },

    /* =============================================
       OWNERSHIP RELATIONSHIPS
    ============================================= */

    investor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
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

    /* =============================================
       SUBSCRIPTION DETAILS
    ============================================= */

    currency: {
      type: String,
      enum: ["USD"],
      default: "USD",
      required: true,
    },

    investedAmount: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      validate: {
        validator: (value) =>
          isValidMoney(value) && Number(value.toString()) > 0,
        message: "Investment amount must be greater than zero.",
      },
    },

    subscriptionNavPerUnit: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      validate: {
        validator: (value) =>
          isValidUnits(value) && Number(value.toString()) > 0,
        message: "Subscription NAV per unit must be greater than zero.",
      },
    },

    /* =============================================
       UNIT OWNERSHIP

       unitsAllocated:
       Units originally issued for this subscription.

       unitsRedeemed:
       Units already redeemed.

       unitsRemaining:
       Current outstanding units.

       Current investment value is calculated using
       current pool NAV per unit.
    ============================================= */

    unitsAllocated: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      validate: {
        validator: (value) =>
          isValidUnits(value) && Number(value.toString()) > 0,
        message: "Allocated units must be greater than zero.",
      },
    },

    unitsRedeemed: {
      type: mongoose.Schema.Types.Decimal128,
      default: unitsZero,
      required: true,
      validate: {
        validator: isValidUnits,
        message: "Redeemed units must be valid.",
      },
    },

    unitsRemaining: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      validate: {
        validator: isValidUnits,
        message: "Remaining units must be valid.",
      },
    },

    unitsReservedForRedemption: {
      type: mongoose.Schema.Types.Decimal128,
      default: "0.00000000",
    },

    /* =============================================
       INVESTMENT STATUS
    ============================================= */

    status: {
      type: String,
      enum: [
        "pending",
        "active",
        "partially_redeemed",
        "redeemed",
        "cancelled",
      ],
      default: "pending",
      required: true,
      index: true,
    },

    /* =============================================
       INVESTMENT DATES
    ============================================= */

    investedAt: {
      type: Date,
      default: null,
    },

    lockupEndsAt: {
      type: Date,
      default: null,
    },

    redemptionAvailableAt: {
      type: Date,
      default: null,
    },

    fullyRedeemedAt: {
      type: Date,
      default: null,
    },

    /* =============================================
       PERFORMANCE FEE ACCOUNTING

       High-water mark is tracked per subscription lot
       to avoid charging performance fees repeatedly
       on profits already subjected to fees.

       Actual fee calculation and charging will be
       implemented in the fee engine.
    ============================================= */

    highWaterMarkPerUnit: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalOne,
      required: true,
      validate: {
        validator: (value) =>
          isValidUnits(value) && Number(value.toString()) > 0,
        message: "High-water mark must be greater than zero.",
      },
    },

    totalManagementFeesPaid: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      required: true,
      validate: {
        validator: isValidMoney,
        message: "Management fees paid must be valid.",
      },
    },

    totalPerformanceFeesPaid: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      required: true,
      validate: {
        validator: isValidMoney,
        message: "Performance fees paid must be valid.",
      },
    },

    /* =============================================
       REDEMPTION ACCOUNTING
    ============================================= */

    totalRedemptionAmount: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      required: true,
      validate: {
        validator: isValidMoney,
        message: "Redemption amount must be valid.",
      },
    },

    /* =============================================
       ADMIN AUDIT FIELDS
    ============================================= */

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    processedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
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

investmentSchema.index({
  investor: 1,
  strategy: 1,
  status: 1,
});

investmentSchema.index({
  pool: 1,
  status: 1,
});

investmentSchema.index({
  investor: 1,
  createdAt: -1,
});

investmentSchema.index({
  status: 1,
  createdAt: -1,
});

/* =====================================================
   MODEL
===================================================== */

const Investment = mongoose.model("Investment", investmentSchema);

module.exports = Investment;
