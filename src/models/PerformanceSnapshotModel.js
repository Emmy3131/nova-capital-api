const mongoose = require("mongoose");

/* =====================================================
   HELPERS
===================================================== */

const isValidDecimal = (value) => {
  if (value === undefined || value === null) return false;

  return Number.isFinite(Number(value.toString()));
};

const decimalZero = () =>
  mongoose.Types.Decimal128.fromString("0.00");

const decimalUnit = () =>
  mongoose.Types.Decimal128.fromString("1.00000000");

/* =====================================================
   PERFORMANCE SNAPSHOT SCHEMA
===================================================== */

const performanceSnapshotSchema = new mongoose.Schema(
  {
    snapshotCode: {
      type: String,
      required: [true, "Snapshot code is required"],
      unique: true,
      uppercase: true,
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

    currency: {
      type: String,
      enum: ["USD"],
      default: "USD",
      required: true,
    },

    snapshotDate: {
      type: Date,
      required: [true, "Snapshot date is required"],
      index: true,
    },

    snapshotType: {
      type: String,
      enum: ["daily", "weekly", "monthly", "quarterly", "annual", "initial"],
      default: "daily",
      required: true,
    },

    cashBalance: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      validate: {
        validator: isValidDecimal,
        message: "Cash balance must be valid",
      },
    },

    openPositionsMarketValue: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      validate: {
        validator: isValidDecimal,
        message: "Positions market value must be valid",
      },
    },

    otherAssets: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      validate: {
        validator: isValidDecimal,
        message: "Other assets must be valid",
      },
    },

    liabilities: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      validate: {
        validator: isValidDecimal,
        message: "Liabilities must be valid",
      },
    },

    accruedManagementFees: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      validate: {
        validator: isValidDecimal,
        message: "Management fees must be valid",
      },
    },

    accruedPerformanceFees: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      validate: {
        validator: isValidDecimal,
        message: "Performance fees must be valid",
      },
    },

    netAssetValue: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      validate: {
        validator: isValidDecimal,
        message: "NAV must be valid",
      },
    },

    totalUnitsIssued: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      validate: {
        validator: isValidDecimal,
        message: "Total units must be valid",
      },
    },

    navPerUnit: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      default: decimalUnit,
      validate: {
        validator: isValidDecimal,
        message: "NAV per unit must be valid",
      },
    },

    realizedProfitLoss: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      validate: {
        validator: isValidDecimal,
        message: "Realized profit or loss must be valid",
      },
    },

    unrealizedProfitLoss: {
      type: mongoose.Schema.Types.Decimal128,
      default: decimalZero,
      validate: {
        validator: isValidDecimal,
        message: "Unrealized profit or loss must be valid",
      },
    },

    previousNavPerUnit: {
      type: mongoose.Schema.Types.Decimal128,
      default: null,
    },

    dailyReturnPercentage: {
      type: Number,
      default: 0,
      validate: {
        validator: (value) => Number.isFinite(value),
        message: "Daily return must be a valid number",
      },
    },

    cumulativeReturnPercentage: {
      type: Number,
      default: 0,
      validate: {
        validator: (value) => Number.isFinite(value),
        message: "Cumulative return must be a valid number",
      },
    },

    valuationVersion: {
      type: Number,
      default: 1,
      min: 1,
    },

    recordedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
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

// Prevent duplicate snapshots for the same pool,
// date and snapshot type.
performanceSnapshotSchema.index(
  {
    pool: 1,
    snapshotDate: 1,
    snapshotType: 1,
  },
  {
    unique: true,
  }
);

performanceSnapshotSchema.index({
  strategy: 1,
  snapshotDate: -1,
});

performanceSnapshotSchema.index({
  pool: 1,
  snapshotDate: -1,
});

/* =====================================================
   MODEL
===================================================== */

module.exports = mongoose.model(
  "PerformanceSnapshot",
  performanceSnapshotSchema
);
