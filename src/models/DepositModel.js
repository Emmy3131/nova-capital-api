
const mongoose = require("mongoose");

/* =====================================================
   PAYMENT METHOD SNAPSHOT

   Preserves the payment instructions that existed
   when the investor created the deposit.
===================================================== */

const paymentMethodSnapshotSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      trim: true,
    },

    type: {
      type: String,
      enum: [
        "crypto",
        "bank_transfer",
        "card",
        "mobile_money",
        "other",
      ],
    },

    currency: {
      type: String,
      trim: true,
    },

    cryptoCurrency: {
      type: String,
      trim: true,
    },

    network: {
      type: String,
      trim: true,
    },

    walletAddress: {
      type: String,
      trim: true,
    },

    qrCodeUrl: {
      type: String,
      trim: true,
    },

    bankName: {
      type: String,
      trim: true,
    },

    bankAccountName: {
      type: String,
      trim: true,
    },

    bankAccountNumber: {
      type: String,
      trim: true,
    },

    bankCode: {
      type: String,
      trim: true,
    },

    provider: {
      type: String,
      trim: true,
    },

    instructions: {
      type: String,
      trim: true,
    },
  },
  {
    _id: false,
  }
);

/* =====================================================
   DEPOSIT SCHEMA
===================================================== */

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

    // Selected payment method type
    paymentMethod: {
      type: String,
      enum: [
        "crypto",
        "bank_transfer",
        "card",
        "mobile_money",
        "other",
      ],
      default: "bank_transfer",
      required: true,
    },

    // Original payment method configuration
    paymentMethodId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PaymentMethod",
    },

    paymentMethodSnapshot: {
      type: paymentMethodSnapshotSchema,
    },

    // Investor's submitted payment reference
    paymentReference: {
      type: String,
      trim: true,
      minlength: 3,
      maxlength: 150,
    },

    // Cryptocurrency transaction hash
    transactionHash: {
      type: String,
      trim: true,
      maxlength: 200,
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

    // Wallet credit processing timestamp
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
  }
);

/* =====================================================
   INDEXES
===================================================== */

depositSchema.index({ investor: 1, createdAt: -1 });
depositSchema.index({ status: 1, createdAt: -1 });
depositSchema.index({ paymentMethodId: 1 });
depositSchema.index({ transactionHash: 1 }, { sparse: true });

const Deposit = mongoose.model("Deposit", depositSchema);

module.exports = Deposit;
