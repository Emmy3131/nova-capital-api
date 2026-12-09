const AdminActivityLog = require("../models/AdminActivityLogsModels");

/* =====================================================
   GET ADMIN ACTIVITY LOGS
===================================================== */

exports.getActivityLogs = async (req, res) => {
  try {
    const { action, investorId, adminId, page = 1, limit = 10 } = req.query;

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);

    const perPage = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 100);

    const filter = {};

    const allowedActions = [
      "update_investor",
      "suspend_investor",
      "reactivate_investor",
    ];

    if (action) {
      if (!allowedActions.includes(action)) {
        return res.status(400).json({
          status: "fail",
          message: "Invalid activity action filter.",
        });
      }

      filter.action = action;
    }

    if (investorId) {
      if (!/^[a-fA-F0-9]{24}$/.test(investorId)) {
        return res.status(400).json({
          status: "fail",
          message: "Invalid investor ID.",
        });
      }

      filter.target = investorId;
    }

    if (adminId) {
      if (!/^[a-fA-F0-9]{24}$/.test(adminId)) {
        return res.status(400).json({
          status: "fail",
          message: "Invalid administrator ID.",
        });
      }

      filter.admin = adminId;
    }

    const skip = (currentPage - 1) * perPage;

    const [activities, totalActivities] = await Promise.all([
      AdminActivityLog.find(filter)
        .populate("admin", "firstName lastName email role")
        .populate("target", "firstName lastName email phone role status")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(perPage),

      AdminActivityLog.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(totalActivities / perPage);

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
