const User = require("../models/UserModel");

/* =========================================
   GET INVESTOR PROFILE
========================================= */

exports.getMyProfile = async (req, res) => {
  try {
    const investor = await User.findById(req.user._id);

    if (!investor) {
      return res.status(404).json({
        status: "fail",
        message: "Investor account not found.",
      });
    }

    if (investor.role !== "investor") {
      return res.status(403).json({
        status: "fail",
        message: "This endpoint is only available to investors.",
      });
    }

    return res.status(200).json({
      status: "success",
      message: "Investor profile retrieved successfully.",
      data: {
        investor,
      },
    });
  } catch (error) {
    console.error("Get investor profile error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve investor profile.",
    });
  }
};


/* =========================================
   GET INVESTOR SETTINGS
========================================= */

exports.getMySettings = async (req, res) => {
  try {
    const investor = await User.findById(req.user._id);

    if (!investor) {
      return res.status(404).json({
        status: "fail",
        message: "Investor account not found.",
      });
    }

    if (investor.role !== "investor") {
      return res.status(403).json({
        status: "fail",
        message: "This endpoint is only available to investors.",
      });
    }

    return res.status(200).json({
      status: "success",
      message: "Investor settings retrieved successfully.",
      data: {
        settings: investor.settings,
      },
    });
  } catch (error) {
    console.error("Get investor settings error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve investor settings.",
    });
  }
};


/* =========================================
   UPDATE INVESTOR SETTINGS
========================================= */

exports.updateMySettings = async (req, res) => {
  try {
    const investor = await User.findById(req.user._id);

    if (!investor) {
      return res.status(404).json({
        status: "fail",
        message: "Investor account not found.",
      });
    }

    if (investor.role !== "investor") {
      return res.status(403).json({
        status: "fail",
        message: "This endpoint is only available to investors.",
      });
    }

    const settings = req.body.settings;

    if (
      !settings ||
      typeof settings !== "object" ||
      Array.isArray(settings)
    ) {
      return res.status(400).json({
        status: "fail",
        message: "Please provide valid settings.",
      });
    }

    const allowedSettings = [
      "language",
      "currency",
      "timezone",
      "emailNotifications",
      "depositAlerts",
      "withdrawalAlerts",
      "investmentAlerts",
      "securityAlerts",
      "marketingEmails",
      "loginAlerts",
      "profileVisibility",
      "compactMode",
    ];

    const booleanSettings = [
      "emailNotifications",
      "depositAlerts",
      "withdrawalAlerts",
      "investmentAlerts",
      "securityAlerts",
      "marketingEmails",
      "loginAlerts",
      "compactMode",
    ];

    const invalidFields = Object.keys(settings).filter(
      (key) => !allowedSettings.includes(key)
    );

    if (invalidFields.length > 0) {
      return res.status(400).json({
        status: "fail",
        message: `Unsupported settings: ${invalidFields.join(", ")}`,
      });
    }

    if (Object.keys(settings).length === 0) {
      return res.status(400).json({
        status: "fail",
        message: "No settings were provided for update.",
      });
    }

    for (const key of booleanSettings) {
      if (
        Object.prototype.hasOwnProperty.call(settings, key) &&
        typeof settings[key] !== "boolean"
      ) {
        return res.status(400).json({
          status: "fail",
          message: `${key} must be true or false.`,
        });
      }
    }

    if (
      settings.language !== undefined &&
      settings.language !== "English"
    ) {
      return res.status(400).json({
        status: "fail",
        message: "Unsupported language.",
      });
    }

    if (
      settings.currency !== undefined &&
      settings.currency !== "USD"
    ) {
      return res.status(400).json({
        status: "fail",
        message: "Unsupported currency.",
      });
    }

    if (
      settings.profileVisibility !== undefined &&
      !["private", "public"].includes(settings.profileVisibility)
    ) {
      return res.status(400).json({
        status: "fail",
        message: "Invalid profile visibility setting.",
      });
    }

    if (
      settings.timezone !== undefined &&
      (
        typeof settings.timezone !== "string" ||
        settings.timezone.trim().length === 0 ||
        settings.timezone.length > 100
      )
    ) {
      return res.status(400).json({
        status: "fail",
        message: "Please provide a valid timezone.",
      });
    }

    allowedSettings.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(settings, key)) {
        investor.set(`settings.${key}`, settings[key]);
      }
    });

    await investor.save();

    return res.status(200).json({
      status: "success",
      message: "Investor settings updated successfully.",
      data: {
        settings: investor.settings,
      },
    });
  } catch (error) {
    console.error("Update investor settings error:", error);

    if (error.name === "ValidationError") {
      return res.status(400).json({
        status: "fail",
        message: error.message,
      });
    }

    return res.status(500).json({
      status: "error",
      message: "Unable to update investor settings.",
    });
  }
};
