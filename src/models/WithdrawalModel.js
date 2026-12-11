const mongoose = require("mongoose");
const crypto = require("crypto");

/* =====================================================
   GENERATE WITHDRAWAL REFERENCE
===================================================== */

const generateWithdrawalReference = () => {
  return `NC-WD-${Date.now()}-${crypto
    .randomBytes(4)
    .toString("hex")
    .toUpperCase()}`;
};

/* =====================================================
   WITHDRAWAL SCHEMA
===================================================== */

const withdrawalSchema = new mongoose.Schema(
  {
    // Investor requesting the withdrawal.
    investor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    // Investor's wallet.
    wallet: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Wallet",
      required: true,
      index: true,
    },

    // Withdrawal amount.
    amount: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      validate: {
        validator: function (value) {
          if (!value) return false;

          const amount = value.toString();

          return /^\d+(\.\d{1,2})?$/.test(amount) && /[1-9]/.test(amount);
        },
        message:
          "Withdrawal amount must be greater than zero and have at most two decimal places.",
      },
    },

    currency: {
      type: String,
      enum: ["USD"],
      default: "USD",
      required: true,
    },

    // Unique withdrawal reference.
    reference: {
      type: String,
      unique: true,
      required: true,
      default: generateWithdrawalReference,
      trim: true,
      index: true,
    },

    // Withdrawal destination.
    paymentMethod: {
      type: String,
      enum: ["bank_transfer"],
      default: "bank_transfer",
      required: true,
    },

    bankDetails: {
      accountName: {
        type: String,
        required: true,
        trim: true,
        maxlength: 150,
      },

      accountNumber: {
        type: String,
        required: true,
        trim: true,
        maxlength: 50,
      },

      bankName: {
        type: String,
        required: true,
        trim: true,
        maxlength: 150,
      },

      bankCountry: {
        type: String,
        required: true,
        trim: true,
        maxlength: 100,
      },
    },

    // Withdrawal lifecycle.
    status: {
      type: String,
      enum: [
        "pending",
        "under_review",
        "approved",
        "processing",
        "successful",
        "rejected",
        "cancelled",
        "failed",
      ],
      default: "pending",
      required: true,
      index: true,
    },

    // Administrator review information.
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    reviewedAt: {
      type: Date,
      default: null,
    },

    adminNote: {
      type: String,
      trim: true,
      maxlength: 500,
      default: "",
    },

    // Administrator approval information.
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    approvedAt: {
      type: Date,
      default: null,
    },

    // Settlement information.
    processedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    processedAt: {
      type: Date,
      default: null,
    },

        // Administrator who confirmed the successful payout.
    completedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    // Date and time the payout was confirmed successful.
    completedAt: {
      type: Date,
      default: null,
    },

    payoutReference: {
      type: String,
      trim: true,
      maxlength: 150,
      default: null,
    },

    failureReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: "",
    },

    // Wallet reservation information.
    reservedAt: {
      type: Date,
      default: null,
    },

    releasedAt: {
      type: Date,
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

withdrawalSchema.index({ investor: 1, createdAt: -1 });
withdrawalSchema.index({ status: 1, createdAt: -1 });
withdrawalSchema.index({ wallet: 1, status: 1 });
withdrawalSchema.index(
  { payoutReference: 1 },
  {
    unique: true,
    partialFilterExpression: {
      payoutReference: { $type: "string" },
    },
  },
);

withdrawalSchema.index({ status: 1, completedAt: -1 });

module.exports = mongoose.model("Withdrawal", withdrawalSchema);
