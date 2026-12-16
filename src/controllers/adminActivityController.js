
const AdminActivityLog = require("../models/AdminActivityLogsModels");

/* =====================================================
   GET ADMIN ACTIVITY LOGS
   FILTERING, POPULATION AND PAGINATION
===================================================== */

exports.getActivityLogs = async (req, res) => {
  try {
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
      100,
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
        return res.status(400).json({
          status: "fail",
          message: "Invalid activity action filter.",
        });
      }

      filter.action = action;
    }

    /* =========================================
       FILTER BY INVESTOR
    ========================================= */

    if (investorId) {
      if (!isValidObjectId(investorId)) {
        return res.status(400).json({
          status: "fail",
          message: "Invalid investor ID.",
        });
      }

      filter.target = investorId;
    }

    /* =========================================
       FILTER BY ADMINISTRATOR
    ========================================= */

    if (adminId) {
      if (!isValidObjectId(adminId)) {
        return res.status(400).json({
          status: "fail",
          message: "Invalid administrator ID.",
        });
      }

      filter.admin = adminId;
    }

    /* =========================================
       FILTER BY RESOURCE TYPE
    ========================================= */

    if (resourceType) {
      if (!allowedResourceTypes.includes(resourceType)) {
        return res.status(400).json({
          status: "fail",
          message:
            "Invalid resource type. Use investor, deposit, wallet, or withdrawal.",
        });
      }

      filter.resourceType = resourceType;
    }

    /* =========================================
       FILTER BY RESOURCE ID / DEPOSIT ID
    ========================================= */

    if (resourceId && depositId && resourceId !== depositId) {
      return res.status(400).json({
        status: "fail",
        message: "Provide only one matching resource ID.",
      });
    }

    const selectedResourceId = resourceId || depositId;

    if (selectedResourceId) {
      if (!isValidObjectId(selectedResourceId)) {
        return res.status(400).json({
          status: "fail",
          message: "Invalid resource ID.",
        });
      }

      filter.resourceId = selectedResourceId;

      if (depositId) {
        if (resourceType && resourceType !== "deposit") {
          return res.status(400).json({
            status: "fail",
            message:
              "depositId can only be used with resourceType=deposit.",
          });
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
          "firstName lastName email phone role status",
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

    return res.status(200).json({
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
  } catch (error) {
    console.error("Get admin activity logs error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve administrator activity logs.",
    });
  }
};
