
const AdminActivityLog = require("../models/AdminActivityLog");

const logAdminActivity = async ({
  req,
  action,
  targetId,
  description,
  changes = [],
}) => {
  if (!req || !req.user || req.user.role !== "admin") {
    throw new Error("A valid administrator is required.");
  }

  if (!targetId) {
    throw new Error("An activity target is required.");
  }

  const activity = await AdminActivityLog.create({
    admin: req.user._id,
    action,
    target: targetId,
    description,
    changes,
    ipAddress: req.ip,
    userAgent: req.get("user-agent") || "",
  });

  return activity;
};

module.exports = logAdminActivity;
