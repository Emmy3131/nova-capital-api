const mongoose = require("mongoose");

const depositSchema = new mongoose.Schema(
  {
    investor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    wallet: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Wallet",
      required: true,
      index: true,
    },

    // Requested USD wallet deposit amount
    amount: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
    },

    currency: {
      type: String,
      enum: ["USD"],
      default: "USD",
      required: true,
    },

    reference: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },

    paymentMethod: {
      type: String,
      enum: ["bank_transfer"],
      default: "bank_transfer",
      required: true,
    },

    paymentReference: {
      type: String,
      trim: true,
      minlength: 3,
      maxlength: 150,
    },

    proofOfPaymentUrl: {
      type: String,
      trim: true,
    },

    // Deposit review and processing status
    status: {
      type: String,
      enum: [
        "pending",
        "under_review",
        "processing",
        "successful",
        "rejected",
        "cancelled",
      ],
      default: "pending",
      required: true,
    },

    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },

    reviewedAt: {
      type: Date,
    },

    verifiedAt: {
      type: Date,
    },

    // Reserved for future wallet-credit processing
    creditedAt: {
      type: Date,
    },

    adminNote: {
      type: String,
      trim: true,
      maxlength: 500,
    },

    failureReason: {
      type: String,
      trim: true,
      maxlength: 500,
    },
  },
  {
    timestamps: true,
  },
);

depositSchema.index({ investor: 1, createdAt: -1 });
depositSchema.index({ status: 1, createdAt: -1 });

const Deposit = mongoose.model("Deposit", depositSchema);

module.exports = Deposit;
