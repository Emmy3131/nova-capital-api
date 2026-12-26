const mongoose = require("mongoose");

const User = require("../models/UserModel");
const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");
const logAdminActivity = require("../utils/adminActivityLogger");

/* =====================================================
   VALIDATE INVESTOR ID
===================================================== */

const validateInvestorId = (id) => {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError("Invalid investor ID.", 400);
  }
};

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

exports.getAllInvestors = catchAsync(async (req, res) => {
  const { search = "", status, page = 1, limit = 10 } = req.query;

  const currentPage = Math.max(parseInt(page, 10) || 1, 1);
  const perPage = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 100);

  const filter = { role: "investor" };

  if (status) {
    const allowedStatuses = ["active", "suspended", "pending"];

    if (!allowedStatuses.includes(status)) {
      throw new AppError("Invalid investor status filter.", 400);
    }

    filter.status = status;
  }

  if (search.trim()) {
    const escapedSearch = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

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
});

/* =====================================================
   GET SINGLE INVESTOR
===================================================== */

exports.getInvestor = catchAsync(async (req, res) => {
  validateInvestorId(req.params.id);

  const investor = await User.findOne({
    _id: req.params.id,
    role: "investor",
  }).select(
    "firstName lastName email phone role status isEmailVerified createdAt lastLoginAt",
  );

  if (!investor) {
    throw new AppError("Investor not found.", 404);
  }

  return res.status(200).json({
    status: "success",
    data: {
      investor,
    },
  });
});

/* =====================================================
   UPDATE INVESTOR
   Records the administrator and changed fields.
===================================================== */

exports.updateInvestor = catchAsync(async (req, res) => {
  validateInvestorId(req.params.id);

  const { firstName, lastName, email, phone } = req.body || {};

  const allowedFields = {};

  if (firstName !== undefined) {
    if (typeof firstName !== "string" || !firstName.trim()) {
      throw new AppError("First name must be a valid non-empty string.", 400);
    }

    allowedFields.firstName = firstName.trim();
  }

  if (lastName !== undefined) {
    if (typeof lastName !== "string" || !lastName.trim()) {
      throw new AppError("Last name must be a valid non-empty string.", 400);
    }

    allowedFields.lastName = lastName.trim();
  }

  if (email !== undefined) {
    if (typeof email !== "string" || !email.trim()) {
      throw new AppError("A valid email address is required.", 400);
    }

    const normalizedEmail = email.trim().toLowerCase();

    const existingUser = await User.findOne({
      email: normalizedEmail,
      _id: { $ne: req.params.id },
    });

    if (existingUser) {
      throw new AppError("This email address is already in use.", 409);
    }

    allowedFields.email = normalizedEmail;
  }

  if (phone !== undefined) {
    if (typeof phone !== "string" || !phone.trim()) {
      throw new AppError("Phone number must be a valid non-empty string.", 400);
    }

    allowedFields.phone = phone.trim();
  }

  if (Object.keys(allowedFields).length === 0) {
    throw new AppError("Provide at least one valid field to update.", 400);
  }

  const existingInvestor = await User.findOne({
    _id: req.params.id,
    role: "investor",
  });

  if (!existingInvestor) {
    throw new AppError("Investor not found.", 404);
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
    throw new AppError("Investor not found.", 404);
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
});

/* =====================================================
   SUSPEND INVESTOR
===================================================== */

exports.suspendInvestor = catchAsync(async (req, res) => {
  validateInvestorId(req.params.id);

  const existingInvestor = await User.findOne({
    _id: req.params.id,
    role: "investor",
  });

  if (!existingInvestor) {
    throw new AppError("Investor not found.", 404);
  }

  if (existingInvestor.status === "suspended") {
    throw new AppError("This investor account is already suspended.", 400);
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
    throw new AppError(
      "The investor account could not be suspended. Please refresh and try again.",
      409,
    );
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
});

/* =====================================================
   REACTIVATE INVESTOR
===================================================== */

exports.reactivateInvestor = catchAsync(async (req, res) => {
  validateInvestorId(req.params.id);

  const existingInvestor = await User.findOne({
    _id: req.params.id,
    role: "investor",
    status: "suspended",
  });

  if (!existingInvestor) {
    throw new AppError("Suspended investor account not found.", 404);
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
    throw new AppError(
      "The investor account could not be reactivated. Please refresh and try again.",
      409,
    );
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
});
