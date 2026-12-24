const mongoose = require("mongoose");

const paymentMethodSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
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
      required: true,
      default: "crypto",
    },

    currency: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      default: "USD",
    },

    // Cryptocurrency details
    cryptoCurrency: {
      type: String,
      uppercase: true,
      trim: true,
    },

    network: {
      type: String,
      uppercase: true,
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

    // Bank transfer details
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

    // Card and other payment providers
    provider: {
      type: String,
      trim: true,
    },

    instructions: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },

    minAmount: {
      type: mongoose.Schema.Types.Decimal128,
      default: null,
    },

    maxAmount: {
      type: mongoose.Schema.Types.Decimal128,
      default: null,
    },

    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },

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

paymentMethodSchema.index({
  isActive: 1,
  type: 1,
  currency: 1,
});

const PaymentMethod = mongoose.model(
  "PaymentMethod",
  paymentMethodSchema
);

module.exports = PaymentMethod;