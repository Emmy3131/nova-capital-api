const mongoose = require("mongoose");
const crypto = require("crypto");

/* =====================================================
   HELPERS
===================================================== */

const generateRedemptionCode = () => {
  return `NC-RED-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
};

const isValidDecimal = (value) => {
  if (value === undefined || value === null) return true;

  const amount = Number(value.toString());

  return Number.isFinite(amount) && amount >= 0;
};

/* =====================================================
   REDEMPTION SCHEMA
===================================================== */

const redemptionSchema = new mongoose.Schema(
  {
    redemptionCode: {
      type: String,
      unique: true,
      default: generateRedemptionCode,
      trim: true,
    },

    reference: {
      type: String,
      unique: true,
      default: generateRedemptionCode,
      trim: true,
    },

    investor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    investment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Investment",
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

    currency: {
      type: String,
      enum: ["USD"],
      default: "USD",
      required: true,
    },

    /* =========================================
       REQUESTED UNITS
    ========================================= */

    unitsRequested: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      validate: {
        validator: isValidDecimal,
        message: "Requested units must be a valid non-negative number.",
      },
    },

    unitsApproved: {
      type: mongoose.Schema.Types.Decimal128,
      default: "0.00000000",
      validate: {
        validator: isValidDecimal,
        message: "Approved units must be a valid non-negative number.",
      },
    },

    unitsRedeemed: {
      type: mongoose.Schema.Types.Decimal128,
      default: "0.00000000",
      validate: {
        validator: isValidDecimal,
        message: "Redeemed units must be a valid non-negative number.",
      },
    },

    /* =========================================
       REDEMPTION VALUATION
    ========================================= */

    redemptionNavPerUnit: {
      type: mongoose.Schema.Types.Decimal128,
      default: null,
    },

    grossRedemptionAmount: {
      type: mongoose.Schema.Types.Decimal128,
      default: "0.00",
      validate: {
        validator: isValidDecimal,
        message: "Gross redemption amount must be non-negative.",
      },
    },

    managementFee: {
      type: mongoose.Schema.Types.Decimal128,
      default: "0.00",
      validate: {
        validator: isValidDecimal,
        message: "Management fee must be non-negative.",
      },
    },

    performanceFee: {
      type: mongoose.Schema.Types.Decimal128,
      default: "0.00",
      validate: {
        validator: isValidDecimal,
        message: "Performance fee must be non-negative.",
      },
    },

    otherFees: {
      type: mongoose.Schema.Types.Decimal128,
      default: "0.00",
      validate: {
        validator: isValidDecimal,
        message: "Other fees must be non-negative.",
      },
    },

    totalFees: {
      type: mongoose.Schema.Types.Decimal128,
      default: "0.00",
      validate: {
        validator: isValidDecimal,
        message: "Total fees must be non-negative.",
      },
    },

    netRedemptionAmount: {
      type: mongoose.Schema.Types.Decimal128,
      default: "0.00",
      validate: {
        validator: isValidDecimal,
        message: "Net redemption amount must be non-negative.",
      },
    },

    /* =========================================
       STATUS
    ========================================= */

    status: {
      type: String,
      enum: [
        "pending",
        "under_review",
        "approved",
        "processing",
        "completed",
        "rejected",
        "cancelled",
        "failed",
      ],
      default: "pending",
      index: true,
    },

    /* =========================================
       REQUEST DETAILS
    ========================================= */

    requestType: {
      type: String,
      enum: ["partial", "full"],
      required: true,
    },

    investorNotes: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: "",
    },

    rejectionReason: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: "",
    },

    cancellationReason: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: "",
    },

    adminNotes: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: "",
    },

    /* =========================================
       PROCESSING DETAILS
    ========================================= */

    requestedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },

    reviewedAt: {
      type: Date,
      default: null,
    },

    approvedAt: {
      type: Date,
      default: null,
    },

    processedAt: {
      type: Date,
      default: null,
    },

    completedAt: {
      type: Date,
      default: null,
    },

    rejectedAt: {
      type: Date,
      default: null,
    },

    cancelledAt: {
      type: Date,
      default: null,
    },

    failedAt: {
      type: Date,
      default: null,
    },

    /* =========================================
       ADMIN REFERENCES
    ========================================= */

    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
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

    /* =========================================
       ACCOUNTING REFERENCES
    ========================================= */

    walletTransaction: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WalletTransaction",
      default: null,
    },

    poolTransaction: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PoolTransaction",
      default: null,
    },

    feeRecords: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Fee",
      },
    ],

    failureReason: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: "",
    },

    notes: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: "",
    },
  },
  {
    timestamps: true,
  }
);

/* =====================================================
   INDEXES
===================================================== */

redemptionSchema.index({
  investor: 1,
  requestedAt: -1,
});

redemptionSchema.index({
  investment: 1,
  status: 1,
});

redemptionSchema.index({
  strategy: 1,
  status: 1,
});

redemptionSchema.index({
  pool: 1,
  requestedAt: -1,
});

/* =====================================================
   MODEL
===================================================== */

const Redemption = mongoose.model(
  "Redemption",
  redemptionSchema
);

module.exports = Redemption;
