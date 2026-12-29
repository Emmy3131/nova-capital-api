const mongoose = require("mongoose");

/* =====================================================
   STRATEGY SCHEMA
===================================================== */

const strategySchema = new mongoose.Schema(
  {
    strategyCode: {
      type: String,
      required: [true, "Strategy code is required."],
      unique: true,
      trim: true,
      uppercase: true,
      maxlength: 30,
      match: [
        /^[A-Z0-9_-]+$/,
        "Strategy code can only contain letters, numbers, hyphens and underscores.",
      ],
    },

    name: {
      type: String,
      required: [true, "Strategy name is required."],
      trim: true,
      maxlength: 100,
    },

    description: {
      type: String,
      required: [true, "Strategy description is required."],
      trim: true,
      maxlength: 3000,
    },

    investmentObjective: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: "",
    },

    strategyType: {
      type: String,
      enum: [
        "equity",
        "forex",
        "crypto",
        "multi_asset",
        "fixed_income",
        "commodities",
        "other",
      ],
      required: true,
    },

    riskLevel: {
      type: String,
      enum: ["low", "moderate", "high", "very_high"],
      required: true,
    },

    currency: {
      type: String,
      enum: ["USD"],
      default: "USD",
      required: true,
    },

    /* =============================================
       INVESTMENT LIMITS
    ============================================= */

    minimumInvestment: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      validate: {
        validator: function (value) {
          if (!value) return false;

          const amount = value.toString();

          return (
            /^\d+(\.\d{1,2})?$/.test(amount) &&
            Number(amount) > 0
          );
        },
        message: "Minimum investment must be greater than zero.",
      },
    },

    maximumInvestment: {
      type: mongoose.Schema.Types.Decimal128,
      default: null,
      validate: {
        validator: function (value) {
          if (value === null || value === undefined) {
            return true;
          }

          const amount = value.toString();

          if (
            !/^\d+(\.\d{1,2})?$/.test(amount) ||
            Number(amount) <= 0
          ) {
            return false;
          }

          return (
            !this.minimumInvestment ||
            Number(amount) >=
              Number(this.minimumInvestment.toString())
          );
        },
        message:
          "Maximum investment must be greater than or equal to minimum investment.",
      },
    },

    /* =============================================
       MANAGEMENT FEES
       RATES ARE PERCENTAGES, NOT DECIMALS.

       Example:
       2 = 2%
    ============================================= */

    managementFeeRate: {
      type: Number,
      default: 0,
      min: [0, "Management fee cannot be negative."],
      max: [100, "Management fee cannot exceed 100%."],
    },

    managementFeeFrequency: {
      type: String,
      enum: ["monthly", "quarterly", "annually"],
      default: "monthly",
    },

    /* =============================================
       PERFORMANCE FEES
    ============================================= */

    performanceFeeRate: {
      type: Number,
      default: 0,
      min: [0, "Performance fee cannot be negative."],
      max: [100, "Performance fee cannot exceed 100%."],
    },

    performanceFeeCalculation: {
      type: String,
      enum: ["high_water_mark"],
      default: "high_water_mark",
    },

    performanceFeeFrequency: {
      type: String,
      enum: ["monthly", "quarterly", "annually", "at_withdrawal"],
      default: "quarterly",
    },

    /* =============================================
       WITHDRAWAL CONDITIONS
    ============================================= */

    lockupPeriodDays: {
      type: Number,
      default: 0,
      min: 0,
      max: 3650,
    },

    redemptionNoticeDays: {
      type: Number,
      default: 0,
      min: 0,
      max: 365,
    },

    /* =============================================
       STRATEGY INFORMATION
    ============================================= */

    benchmark: {
      type: String,
      trim: true,
      maxlength: 100,
      default: "",
    },

    riskDisclosure: {
      type: String,
      trim: true,
      maxlength: 3000,
      default: "",
    },

    isFeatured: {
      type: Boolean,
      default: false,
    },

    /* =============================================
       STRATEGY STATUS

       draft:
       Not yet available to investors.

       active:
       Open to new subscriptions.

       paused:
       No new subscriptions accepted.

       closed:
       Permanently closed to new subscriptions.
    ============================================= */

    status: {
      type: String,
      enum: ["draft", "active", "paused", "closed"],
      default: "draft",
      required: true,
      index: true,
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

strategySchema.index({ status: 1, createdAt: -1 });
strategySchema.index({ strategyType: 1, riskLevel: 1 });
strategySchema.index({ isFeatured: 1, status: 1 });

/* =====================================================
   MODEL
===================================================== */

const Strategy = mongoose.model("Strategy", strategySchema);

module.exports = Strategy;
