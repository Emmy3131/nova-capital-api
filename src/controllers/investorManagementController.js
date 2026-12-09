const mongoose = require("mongoose");
const User = require("../models/UserModel");
const logAdminActivity = require("../utils/adminActivityLogger");

/* =====================================================
   RECORD ADMIN ACTIVITY
   Logging failures must not hide a successful update.
===================================================== */

const recordActivity = async (payload) => {
  try {
    await logAdminActivity(payload);
    return true;
  } catch (error) {
    console.error("CRITICAL: Admin activity log could not be saved:", error);
    return false;
  }
};

/* =====================================================
   GET ALL INVESTORS
   Supports search, status filtering and pagination.
===================================================== */

exports.getAllInvestors = async (req, res) => {
  try {
    const { search = "", status, page = 1, limit = 10 } = req.query;

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 100);

    const filter = { role: "investor" };

    if (status) {
      const allowedStatuses = ["active", "suspended", "pending"];

      if (!allowedStatuses.includes(status)) {
        return res.status(400).json({
          status: "fail",
          message: "Invalid investor status filter.",
        });
      }

      filter.status = status;
    }

    if (search.trim()) {
      const escapedSearch = search
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

      const searchRegex = new RegExp(escapedSearch, "i");

      filter.$or = [
        { firstName: searchRegex },
        { lastName: searchRegex },
        { email: searchRegex },
        { phone: searchRegex },
      ];
    }

    const skip = (currentPage - 1) * perPage;

    const [investors, totalInvestors] = await Promise.all([
      User.find(filter)
        .select(
          "firstName lastName email phone role status isEmailVerified createdAt lastLoginAt",
        )
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(perPage),

      User.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(totalInvestors / perPage);

    return res.status(200).json({
      status: "success",
      results: investors.length,
      pagination: {
        currentPage,
        perPage,
        totalInvestors,
        totalPages,
        hasNextPage: currentPage < totalPages,
        hasPreviousPage: currentPage > 1,
      },
      data: {
        investors,
      },
    });
  } catch (error) {
    console.error("Get all investors error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve investors.",
    });
  }
};

/* =====================================================
   GET SINGLE INVESTOR
===================================================== */

exports.getInvestor = async (req, res) => {
  try {
    const investor = await User.findOne({
      _id: req.params.id,
      role: "investor",
    }).select(
      "firstName lastName email phone role status isEmailVerified createdAt lastLoginAt",
    );

    if (!investor) {
      return res.status(404).json({
        status: "fail",
        message: "Investor not found.",
      });
    }

    return res.status(200).json({
      status: "success",
      data: {
        investor,
      },
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        status: "fail",
        message: "Invalid investor ID.",
      });
    }

    console.error("Get investor error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve investor.",
    });
  }
};

/* =====================================================
   UPDATE INVESTOR
   Records the administrator and changed fields.
===================================================== */

exports.updateInvestor = async (req, res) => {
  try {
    const { firstName, lastName, email, phone } = req.body || {};

    const allowedFields = {};

    if (firstName !== undefined) {
      if (typeof firstName !== "string" || !firstName.trim()) {
        return res.status(400).json({
          status: "fail",
          message: "First name must be a valid non-empty string.",
        });
      }

      allowedFields.firstName = firstName.trim();
    }

    if (lastName !== undefined) {
      if (typeof lastName !== "string" || !lastName.trim()) {
        return res.status(400).json({
          status: "fail",
          message: "Last name must be a valid non-empty string.",
        });
      }

      allowedFields.lastName = lastName.trim();
    }

    if (email !== undefined) {
      if (typeof email !== "string" || !email.trim()) {
        return res.status(400).json({
          status: "fail",
          message: "A valid email address is required.",
        });
      }

      const normalizedEmail = email.trim().toLowerCase();

      const existingUser = await User.findOne({
        email: normalizedEmail,
        _id: { $ne: req.params.id },
      });

      if (existingUser) {
        return res.status(409).json({
          status: "fail",
          message: "This email address is already in use.",
        });
      }

      allowedFields.email = normalizedEmail;
    }

    if (phone !== undefined) {
      if (typeof phone !== "string" || !phone.trim()) {
        return res.status(400).json({
          status: "fail",
          message: "Phone number must be a valid non-empty string.",
        });
      }

      allowedFields.phone = phone.trim();
    }

    if (Object.keys(allowedFields).length === 0) {
      return res.status(400).json({
        status: "fail",
        message: "Provide at least one valid field to update.",
      });
    }

    const existingInvestor = await User.findOne({
      _id: req.params.id,
      role: "investor",
    });

    if (!existingInvestor) {
      return res.status(404).json({
        status: "fail",
        message: "Investor not found.",
      });
    }

    const investor = await User.findOneAndUpdate(
      {
        _id: req.params.id,
        role: "investor",
      },
      {
        $set: allowedFields,
      },
      {
        new: true,
        runValidators: true,
      },
    ).select(
      "firstName lastName email phone role status isEmailVerified createdAt lastLoginAt",
    );

    if (!investor) {
      return res.status(404).json({
        status: "fail",
        message: "Investor not found.",
      });
    }

    const changes = Object.keys(allowedFields)
      .filter((field) => {
        return existingInvestor[field] !== investor[field];
      })
      .map((field) => ({
        field,
        oldValue: existingInvestor[field],
        newValue: investor[field],
      }));

    let activityLogged = true;

    if (changes.length > 0) {
      activityLogged = await recordActivity({
        req,
        action: "update_investor",
        targetId: investor._id,
        description: `Updated investor details: ${changes
          .map((change) => change.field)
          .join(", ")}`,
        changes,
      });
    }

    return res.status(200).json({
      status: "success",
      message: activityLogged
        ? "Investor details updated successfully."
        : "Investor details were updated, but the activity log could not be saved.",
      ...(activityLogged ? {} : { auditLogWarning: true }),
      data: {
        investor,
      },
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        status: "fail",
        message: "Invalid investor ID.",
      });
    }

    if (error.code === 11000) {
      return res.status(409).json({
        status: "fail",
        message: "This email address is already in use.",
      });
    }

    if (error.name === "ValidationError") {
      return res.status(400).json({
        status: "fail",
        message: error.message,
      });
    }

    console.error("Update investor error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to update investor.",
    });
  }
};

/* =====================================================
   SUSPEND INVESTOR
===================================================== */

exports.suspendInvestor = async (req, res) => {
  try {
    const existingInvestor = await User.findOne({
      _id: req.params.id,
      role: "investor",
    });

    if (!existingInvestor) {
      return res.status(404).json({
        status: "fail",
        message: "Investor not found.",
      });
    }

    if (existingInvestor.status === "suspended") {
      return res.status(400).json({
        status: "fail",
        message: "This investor account is already suspended.",
      });
    }

    const oldStatus = existingInvestor.status;

    const investor = await User.findOneAndUpdate(
      {
        _id: req.params.id,
        role: "investor",
        status: { $ne: "suspended" },
      },
      {
        $set: { status: "suspended" },
        $inc: { tokenVersion: 1 },
      },
      {
        new: true,
      },
    ).select(
      "firstName lastName email phone role status isEmailVerified createdAt lastLoginAt",
    );

    if (!investor) {
      return res.status(409).json({
        status: "fail",
        message:
          "The investor account could not be suspended. Please refresh and try again.",
      });
    }

    const activityLogged = await recordActivity({
      req,
      action: "suspend_investor",
      targetId: investor._id,
      description: "Suspended an investor account.",
      changes: [
        {
          field: "status",
          oldValue: oldStatus,
          newValue: "suspended",
        },
      ],
    });

    return res.status(200).json({
      status: "success",
      message: activityLogged
        ? "Investor account suspended successfully."
        : "Investor account was suspended, but the activity log could not be saved.",
      ...(activityLogged ? {} : { auditLogWarning: true }),
      data: {
        investor,
      },
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        status: "fail",
        message: "Invalid investor ID.",
      });
    }

    console.error("Suspend investor error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to suspend investor account.",
    });
  }
};

/* =====================================================
   REACTIVATE INVESTOR
===================================================== */

exports.reactivateInvestor = async (req, res) => {
  try {
    const existingInvestor = await User.findOne({
      _id: req.params.id,
      role: "investor",
      status: "suspended",
    });

    if (!existingInvestor) {
      return res.status(404).json({
        status: "fail",
        message: "Suspended investor account not found.",
      });
    }

    const oldStatus = existingInvestor.status;

    const investor = await User.findOneAndUpdate(
      {
        _id: req.params.id,
        role: "investor",
        status: "suspended",
      },
      {
        $set: { status: "active" },
        $inc: { tokenVersion: 1 },
      },
      {
        new: true,
      },
    ).select(
      "firstName lastName email phone role status isEmailVerified createdAt lastLoginAt",
    );

    if (!investor) {
      return res.status(409).json({
        status: "fail",
        message:
          "The investor account could not be reactivated. Please refresh and try again.",
      });
    }

    const activityLogged = await recordActivity({
      req,
      action: "reactivate_investor",
      targetId: investor._id,
      description: "Reactivated an investor account.",
      changes: [
        {
          field: "status",
          oldValue: oldStatus,
          newValue: "active",
        },
      ],
    });

    return res.status(200).json({
      status: "success",
      message: activityLogged
        ? "Investor account reactivated successfully."
        : "Investor account was reactivated, but the activity log could not be saved.",
      ...(activityLogged ? {} : { auditLogWarning: true }),
      data: {
        investor,
      },
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        status: "fail",
        message: "Invalid investor ID.",
      });
    }

    console.error("Reactivate investor error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to reactivate investor account.",
    });
  }
};
