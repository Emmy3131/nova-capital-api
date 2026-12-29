const mongoose = require("mongoose");

const adminActivityLogSchema = new mongoose.Schema(
  {
    // Administrator who performed the action.
    admin: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    // Type of administrative action.
    action: {
      type: String,
      required: true,
      enum: [
        // Investor management.
        "update_investor",
        "suspend_investor",
        "reactivate_investor",

        // Deposit management.
        "review_deposit",
        "reject_deposit",
        "process_deposit",

        // Wallet management.
        "freeze_wallet",
        "unfreeze_wallet",
        "adjust_wallet",

        // Withdrawal management.
        "review_withdrawal",
        "approve_withdrawal",
        "reject_withdrawal",
        "process_withdrawal",
        "complete_withdrawal",
        "fail_withdrawal",

        // Strategy management.
        "create_strategy",
        "update_strategy",
        "activate_strategy",
        "pause_strategy",
        "close_strategy",
        "feature_strategy",
        "unfeature_strategy",
        "record_pool_valuation",

        // Trade management.
        "create_trade",
        "post_trade",
        "reverse_trade",

        "update_position_valuation",

        "review_redemption",
        "approve_redemption",
        "reject_redemption",
        "process_redemption",
        "complete_redemption",
      ],
    },

    // Investor affected by the action, when applicable.
    target: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
    },

    // Resource affected by the action.
    resourceType: {
      type: String,
      enum: [
        "investor",
        "deposit",
        "wallet",
        "withdrawal",
        "strategy",
        "strategy_pool",
      ],
      default: "investor",
    },

    resourceId: {
      type: mongoose.Schema.Types.ObjectId,
    },

    // Human-readable description.
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },

    // Previous and updated values.
    changes: [
      {
        field: {
          type: String,
          required: true,
        },

        oldValue: {
          type: mongoose.Schema.Types.Mixed,
        },

        newValue: {
          type: mongoose.Schema.Types.Mixed,
        },
      },
    ],

    // Request information.
    ipAddress: {
      type: String,
      trim: true,
      maxlength: 100,
    },

    userAgent: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
  },
  {
    timestamps: true,
  },
);

// Indexes for activity history.
adminActivityLogSchema.index({ admin: 1, createdAt: -1 });
adminActivityLogSchema.index({ target: 1, createdAt: -1 });
adminActivityLogSchema.index({ action: 1, createdAt: -1 });

adminActivityLogSchema.index({
  resourceType: 1,
  resourceId: 1,
  createdAt: -1,
});

const AdminActivityLog = mongoose.model(
  "AdminActivityLog",
  adminActivityLogSchema,
);

module.exports = AdminActivityLog;
