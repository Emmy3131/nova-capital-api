const mongoose = require("mongoose");

const walletSchema = new mongoose.Schema(
  {
    investor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
      index: true,
    },

    currency: {
      type: String,
      enum: ["USD"],
      default: "USD",
      required: true,
    },

    // Total wallet funds.
    balance: {
      type: mongoose.Schema.Types.Decimal128,
      default: () => mongoose.Types.Decimal128.fromString("0.00"),
      required: true,
    },

    // Funds reserved for pending withdrawals.
    reservedBalance: {
      type: mongoose.Schema.Types.Decimal128,
      default: () => mongoose.Types.Decimal128.fromString("0.00"),
      required: true,
    },

    status: {
      type: String,
      enum: ["active", "frozen"],
      default: "active",
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

const Wallet = mongoose.model("Wallet", walletSchema);

module.exports = Wallet;
