const AdminActivityLog = require("../models/AdminActivityLogsModels");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =====================================================
   GET ADMIN ACTIVITY LOGS
   FILTERING, POPULATION AND PAGINATION
===================================================== */

exports.getActivityLogs = catchAsync(async (req, res, next) => {
  const {
    action,
    investorId,
    adminId,
    resourceType,
    resourceId,
    depositId,
    page = 1,
    limit = 10,
  } = req.query;

  /* =========================================
     PAGINATION VALIDATION
  ========================================= */

  const currentPage = Math.max(parseInt(page, 10) || 1, 1);

  const perPage = Math.min(
    Math.max(parseInt(limit, 10) || 10, 1),
    100
  );

  const filter = {};

  /* =========================================
     ALLOWED ACTIONS
  ========================================= */

  const allowedActions = [
    // Investor management
    "update_investor",
    "suspend_investor",
    "reactivate_investor",

    // Deposit management
    "review_deposit",
    "reject_deposit",
    "process_deposit",

    // Wallet management
    "freeze_wallet",
    "unfreeze_wallet",
    "adjust_wallet",

    // Withdrawal management
    "review_withdrawal",
    "approve_withdrawal",
    "reject_withdrawal",
    "process_withdrawal",
    "complete_withdrawal",
    "fail_withdrawal",
  ];

  const allowedResourceTypes = [
    "investor",
    "deposit",
    "wallet",
    "withdrawal",
  ];

  const isValidObjectId = (id) =>
    /^[a-fA-F0-9]{24}$/.test(id);

  /* =========================================
     FILTER BY ACTION
  ========================================= */

  if (action) {
    if (!allowedActions.includes(action)) {
      throw new AppError(
        "Invalid activity action filter.",
        400
      );
    }

    filter.action = action;
  }

  /* =========================================
     FILTER BY INVESTOR
  ========================================= */

  if (investorId) {
    if (!isValidObjectId(investorId)) {
      throw new AppError(
        "Invalid investor ID.",
        400
      );
    }

    filter.target = investorId;
  }

  /* =========================================
     FILTER BY ADMINISTRATOR
  ========================================= */

  if (adminId) {
    if (!isValidObjectId(adminId)) {
      throw new AppError(
        "Invalid administrator ID.",
        400
      );
    }

    filter.admin = adminId;
  }

  /* =========================================
     FILTER BY RESOURCE TYPE
  ========================================= */

  if (resourceType) {
    if (!allowedResourceTypes.includes(resourceType)) {
      throw new AppError(
        "Invalid resource type. Use investor, deposit, wallet, or withdrawal.",
        400
      );
    }

    filter.resourceType = resourceType;
  }

  /* =========================================
     FILTER BY RESOURCE ID / DEPOSIT ID
  ========================================= */

  if (resourceId && depositId && resourceId !== depositId) {
    throw new AppError(
      "Provide only one matching resource ID.",
      400
    );
  }

  const selectedResourceId = resourceId || depositId;

  if (selectedResourceId) {
    if (!isValidObjectId(selectedResourceId)) {
      throw new AppError(
        "Invalid resource ID.",
        400
      );
    }

    filter.resourceId = selectedResourceId;

    if (depositId) {
      if (resourceType && resourceType !== "deposit") {
        throw new AppError(
          "depositId can only be used with resourceType=deposit.",
          400
        );
      }

      filter.resourceType = "deposit";
    }
  }

  /* =========================================
     PAGINATION QUERY
  ========================================= */

  const skip = (currentPage - 1) * perPage;

  const [activities, totalActivities] = await Promise.all([
    AdminActivityLog.find(filter)
      .populate("admin", "firstName lastName email role")
      .populate(
        "target",
        "firstName lastName email phone role status"
      )
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(perPage),

    AdminActivityLog.countDocuments(filter),
  ]);

  const totalPages = Math.ceil(totalActivities / perPage);

  /* =========================================
     RESPONSE
  ========================================= */

  res.status(200).json({
    status: "success",
    results: activities.length,

    pagination: {
      currentPage,
      perPage,
      totalActivities,
      totalPages,
      hasNextPage: currentPage < totalPages,
      hasPreviousPage: currentPage > 1,
    },

    filters: {
      action: action || null,
      investorId: investorId || null,
      adminId: adminId || null,
      resourceType: filter.resourceType || null,
      resourceId: selectedResourceId || null,
    },

    data: {
      activities,
    },
  });
});
