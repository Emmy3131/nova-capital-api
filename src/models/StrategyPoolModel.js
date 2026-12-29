const mongoose = require("mongoose");

/* =====================================================
   DECIMAL VALIDATION HELPERS
===================================================== */

const isValidMoney = (value) => {
  if (value === null || value === undefined) {
    return false;
  }

  const amount = value.toString();

  return /^\d+(\.\d{1,2})?$/.test(amount);
};

const isValidDecimal = (value, maxDecimals = 8) => {
  if (value === null || value === undefined) {
    return false;
  }

  const amount = value.toString();

  const pattern = new RegExp(
    `^\\d+(\\.\\d{1,${maxDecimals}})?$`
  );

  return pattern.test(amount);
};

const decimalZero = () =>
  mongoose.Types.Decimal128.fromString("0.00");

const decimalUnit = () =>
  mongoose.Types.Decimal128.fromString("1.00000000");

/* =====================================================
   STRATEGY POOL SCHEMA
===================================================== */

const strategyPoolSchema = new mongoose.Schema(
  {
    /* =============================================
       POOL IDENTIFICATION
    ============================================= */

    poolCode: {
      type: String,
      required: [true, "Pool code is required."],
      unique: true,
      trim: true,
      uppercase: true,
      maxlength: 40,
    },

    strategy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Strategy",
      required: true,
      unique: true,
      index: true,
    },

    name: {
      type: String,
      required: [true, "Pool name is required."],
      trim: true,
      maxlength: 120,
    },

    currency: {
      type: String,
      enum: ["USD"],
      default: "USD",
      required: true,
    },

    /* =============================================
       POOL STATUS
    ============================================= */

    status: {
      type: String,
      enum: [
        "initializing",
        "open",
        "paused",
        "closing",
        "closed",
      ],
      default: "initializing",
      required: true,
      index: true,
    },

    /* =============================================
       INVESTOR CAPITAL HISTORY

       These are cumulative accounting totals.
       They are not added directly to NAV.
    ============================================= */

    totalSubscriptions: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      required: true,
      validate: {
        validator: isValidMoney,
        message: "Total subscriptions must be a valid USD amount.",
      },
    },

    totalRedemptions: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      required: true,
      validate: {
        validator: isValidMoney,
        message: "Total redemptions must be a valid USD amount.",
      },
    },

    /* =============================================
       CURRENT POOL ASSETS

       Cash:
       Money available inside the trading pool.

       Open positions:
       Current market value of active trades.

       Other assets:
       Other assets or receivables belonging to
       the pool.
    ============================================= */

    cashBalance: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      required: true,
      validate: {
        validator: isValidMoney,
        message: "Cash balance must be a valid USD amount.",
      },
    },

    openPositionsMarketValue: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      required: true,
      validate: {
        validator: isValidMoney,
        message: "Open positions value must be a valid USD amount.",
      },
    },

    otherAssets: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      required: true,
      validate: {
        validator: isValidMoney,
        message: "Other assets must be a valid USD amount.",
      },
    },

    /* =============================================
       POOL LIABILITIES AND FEES
    ============================================= */

    liabilities: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      required: true,
      validate: {
        validator: isValidMoney,
        message: "Liabilities must be a valid USD amount.",
      },
    },

    accruedManagementFees: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      required: true,
      validate: {
        validator: isValidMoney,
        message: "Accrued management fees must be a valid USD amount.",
      },
    },

    accruedPerformanceFees: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      required: true,
      validate: {
        validator: isValidMoney,
        message: "Accrued performance fees must be a valid USD amount.",
      },
    },

    /* =============================================
       PROFIT AND LOSS

       Informational accounting totals.

       Do not add these again to NAV if their
       effects are already reflected in cash or
       open-position market values.
    ============================================= */

    realizedProfitLoss: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      required: true,
    },

    unrealizedProfitLoss: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      required: true,
    },

    /* =============================================
       NET ASSET VALUE

       NAV =
       Cash
       + Open position market value
       + Other assets
       - Liabilities
       - Accrued management fees
       - Accrued performance fees
    ============================================= */

    netAssetValue: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      required: true,
      validate: {
        validator: isValidMoney,
        message: "Net asset value must be a valid USD amount.",
      },
    },

    /* =============================================
       UNIT-BASED INVESTOR ACCOUNTING

       Initial NAV per unit = $1.00.

       Units are allocated to investors when
       subscriptions are processed.
    ============================================= */

    totalUnitsIssued: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      required: true,
      validate: {
        validator: (value) => isValidDecimal(value, 8),
        message: "Total units must be a valid decimal amount.",
      },
    },

    navPerUnit: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalUnit,
      required: true,
      validate: {
        validator: (value) => isValidDecimal(value, 8),
        message: "NAV per unit must be a valid decimal amount.",
      },
    },

    /* =============================================
       VALUATION TRACKING
    ============================================= */

    lastValuationAt: {
      type: Date,
      default: null,
    },

    valuationVersion: {
      type: Number,
      default: 0,
      min: 0,
    },

    /* =============================================
       OPTIONAL EXTERNAL ACCOUNT REFERENCE

       Multiple strategy pools may use the same
       external custody or brokerage account.

       This field is an identifier only; it does
       not connect to a brokerage API.
    ============================================= */

    externalAccountReference: {
      type: String,
      trim: true,
      maxlength: 100,
      default: null,
    },

    /* =============================================
       ADMIN AUDIT FIELDS
    ============================================= */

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

strategyPoolSchema.index({
  status: 1,
  createdAt: -1,
});

/* =====================================================
   MODEL
===================================================== */

const StrategyPool = mongoose.model(
  "StrategyPool",
  strategyPoolSchema
);

module.exports = StrategyPool;
