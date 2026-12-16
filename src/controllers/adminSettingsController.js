
const AdminSettings = require("../models/AdminSettings");

/* =========================================
   GET ADMIN PLATFORM SETTINGS
========================================= */

exports.getAdminSettings = async (req, res) => {
  try {
    let settings = await AdminSettings.findOne();

    if (!settings) {
      settings = await AdminSettings.create({
        platformName: "Nova Capital",
        currency: "USD",
      });
    }

    return res.status(200).json({
      status: "success",
      message: "Platform settings retrieved successfully.",
      data: {
        settings,
      },
    });
  } catch (error) {
    console.error("Get Admin Settings Error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve platform settings.",
    });
  }
};

/* =========================================
   UPDATE ADMIN PLATFORM SETTINGS
========================================= */

exports.updateAdminSettings = async (req, res) => {
  try {
    const {
      platformName,
      supportEmail,
      supportPhone,
      currency,
      notifications,
    } = req.body;

    if (
      platformName !== undefined &&
      (typeof platformName !== "string" || !platformName.trim())
    ) {
      return res.status(400).json({
        status: "error",
        message: "Platform name is required.",
      });
    }

    if (
      supportEmail !== undefined &&
      typeof supportEmail !== "string"
    ) {
      return res.status(400).json({
        status: "error",
        message: "Support email must be a string.",
      });
    }

    if (
      supportPhone !== undefined &&
      typeof supportPhone !== "string"
    ) {
      return res.status(400).json({
        status: "error",
        message: "Support phone must be a string.",
      });
    }

    if (currency !== undefined && currency !== "USD") {
      return res.status(400).json({
        status: "error",
        message: "Only USD currency is currently supported.",
      });
    }

    const allowedNotifications = [
      "deposits",
      "withdrawals",
      "newInvestors",
      "securityAlerts",
    ];

    const updates = {};

    if (platformName !== undefined) {
      updates.platformName = platformName.trim();
    }

    if (supportEmail !== undefined) {
      updates.supportEmail = supportEmail.trim().toLowerCase();
    }

    if (supportPhone !== undefined) {
      updates.supportPhone = supportPhone.trim();
    }

    if (currency !== undefined) {
      updates.currency = currency;
    }

    if (notifications !== undefined) {
      if (
        typeof notifications !== "object" ||
        notifications === null ||
        Array.isArray(notifications)
      ) {
        return res.status(400).json({
          status: "error",
          message: "Notifications must be a valid object.",
        });
      }

      for (const [key, value] of Object.entries(notifications)) {
        if (!allowedNotifications.includes(key)) {
          return res.status(400).json({
            status: "error",
            message: `Invalid notification setting: ${key}`,
          });
        }

        if (typeof value !== "boolean") {
          return res.status(400).json({
            status: "error",
            message: `Notification setting ${key} must be true or false.`,
          });
        }

        updates[`notifications.${key}`] = value;
      }
    }

    updates.updatedBy = req.user._id;

    let settings = await AdminSettings.findOne();

    if (!settings) {
      settings = await AdminSettings.create({
        platformName: updates.platformName || "Nova Capital",
        supportEmail: updates.supportEmail || "",
        supportPhone: updates.supportPhone || "",
        currency: updates.currency || "USD",
        updatedBy: req.user._id,
      });

      if (notifications) {
        for (const [key, value] of Object.entries(notifications)) {
          if (allowedNotifications.includes(key)) {
            settings.notifications[key] = value;
          }
        }

        await settings.save();
      }
    } else {
      settings = await AdminSettings.findByIdAndUpdate(
        settings._id,
        { $set: updates },
        {
          new: true,
          runValidators: true,
        }
      );
    }

    return res.status(200).json({
      status: "success",
      message: "Platform settings updated successfully.",
      data: {
        settings,
      },
    });
  } catch (error) {
    console.error("Update Admin Settings Error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to update platform settings.",
    });
  }
};
