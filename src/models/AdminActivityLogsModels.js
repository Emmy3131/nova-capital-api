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
      enum: ["update_investor", "suspend_investor", "reactivate_investor"],
    },

    // Investor affected by the action.
    target: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    // Human-readable description of the action.
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },

    // Previous and updated values of changed fields.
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

    // Request information for traceability.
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

// Useful indexes for retrieving activity history.
adminActivityLogSchema.index({ admin: 1, createdAt: -1 });
adminActivityLogSchema.index({ target: 1, createdAt: -1 });
adminActivityLogSchema.index({ action: 1, createdAt: -1 });

const AdminActivityLog = mongoose.model(
  "AdminActivityLog",
  adminActivityLogSchema,
);

module.exports = AdminActivityLog;
