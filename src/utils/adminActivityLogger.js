
const AdminActivityLog = require("../models/AdminActivityLogsModels");

const logAdminActivity = async ({
  req,
  action,
  targetId = null,
  resourceType = "investor",
  resourceId = null,
  description,
  changes = [],
  session = null,
}) => {
  if (!req || !req.user || req.user.role !== "admin") {
    throw new Error("A valid administrator is required.");
  }

  if (!description || !description.trim()) {
    throw new Error("An activity description is required.");
  }

  if (!targetId && !resourceId) {
    throw new Error("An activity target or resource ID is required.");
  }

  const activityData = {
    admin: req.user._id,
    action,
    resourceType,
    description,
    changes,
    ipAddress: req.ip,
    userAgent: req.get("user-agent") || "",
  };

  if (targetId) activityData.target = targetId;
  if (resourceId) activityData.resourceId = resourceId;

  // When a session is supplied, save the log inside that transaction.
  if (session) {
    const [activity] = await AdminActivityLog.create(
      [activityData],
      { session },
    );

    return activity;
  }

  // Existing callers can continue using the logger without a session.
  return AdminActivityLog.create(activityData);
};

module.exports = logAdminActivity;
