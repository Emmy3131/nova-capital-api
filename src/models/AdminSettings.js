const mongoose = require("mongoose");

const adminSettingsSchema = new mongoose.Schema(
  {
    platformName: {
      type: String,
      required: true,
      default: "Nova Capital",
      trim: true,
    },

    supportEmail: {
      type: String,
      default: "",
      trim: true,
      lowercase: true,
    },

    supportPhone: {
      type: String,
      default: "",
      trim: true,
    },

    currency: {
      type: String,
      enum: ["USD"],
      default: "USD",
    },

    notifications: {
      deposits: {
        type: Boolean,
        default: true,
      },

      withdrawals: {
        type: Boolean,
        default: true,
      },

      newInvestors: {
        type: Boolean,
        default: true,
      },

      securityAlerts: {
        type: Boolean,
        default: true,
      },
    },

    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

module.exports = mongoose.model("AdminSettings", adminSettingsSchema);
