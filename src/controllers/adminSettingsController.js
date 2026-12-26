
const AdminSettings = require("../models/AdminSettings");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =========================================
   CONSTANTS
========================================= */

const DEFAULT_PLATFORM_NAME = "Nova Capital";
const DEFAULT_CURRENCY = "USD";

const ALLOWED_NOTIFICATIONS = [
  "deposits",
  "withdrawals",
  "newInvestors",
  "securityAlerts",
];

/* =========================================
   GET ADMIN PLATFORM SETTINGS
========================================= */

exports.getAdminSettings = catchAsync(async (req, res) => {
  let settings = await AdminSettings.findOne();

  if (!settings) {
    settings = await AdminSettings.create({
      platformName: DEFAULT_PLATFORM_NAME,
      currency: DEFAULT_CURRENCY,
    });
  }

  return res.status(200).json({
    status: "success",
    message: "Platform settings retrieved successfully.",
    data: {
      settings,
    },
  });
});

/* =========================================
   UPDATE ADMIN PLATFORM SETTINGS
========================================= */

exports.updateAdminSettings = catchAsync(async (req, res) => {
  const {
    platformName,
    supportEmail,
    supportPhone,
    currency,
    notifications,
  } = req.body;

  /* =========================================
     VALIDATE PLATFORM NAME
  ========================================= */

  if (
    platformName !== undefined &&
    (typeof platformName !== "string" || !platformName.trim())
  ) {
    throw new AppError("Platform name is required.", 400);
  }

  /* =========================================
     VALIDATE SUPPORT EMAIL
  ========================================= */

  if (
    supportEmail !== undefined &&
    typeof supportEmail !== "string"
  ) {
    throw new AppError("Support email must be a string.", 400);
  }

  /* =========================================
     VALIDATE SUPPORT PHONE
  ========================================= */

  if (
    supportPhone !== undefined &&
    typeof supportPhone !== "string"
  ) {
    throw new AppError("Support phone must be a string.", 400);
  }

  /* =========================================
     VALIDATE CURRENCY
  ========================================= */

  if (currency !== undefined && currency !== DEFAULT_CURRENCY) {
    throw new AppError(
      "Only USD currency is currently supported.",
      400
    );
  }

  /* =========================================
     PREPARE SETTINGS UPDATES
  ========================================= */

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

  /* =========================================
     VALIDATE NOTIFICATION SETTINGS
  ========================================= */

  if (notifications !== undefined) {
    if (
      typeof notifications !== "object" ||
      notifications === null ||
      Array.isArray(notifications)
    ) {
      throw new AppError(
        "Notifications must be a valid object.",
        400
      );
    }

    for (const [key, value] of Object.entries(notifications)) {
      if (!ALLOWED_NOTIFICATIONS.includes(key)) {
        throw new AppError(
          `Invalid notification setting: ${key}`,
          400
        );
      }

      if (typeof value !== "boolean") {
        throw new AppError(
          `Notification setting ${key} must be true or false.`,
          400
        );
      }

      updates[`notifications.${key}`] = value;
    }
  }

  /* =========================================
     RECORD ADMIN WHO UPDATED SETTINGS
  ========================================= */

  updates.updatedBy = req.user._id;

  /* =========================================
     FIND EXISTING SETTINGS
  ========================================= */

  let settings = await AdminSettings.findOne();

  /* =========================================
     CREATE SETTINGS IF THEY DO NOT EXIST
  ========================================= */

  if (!settings) {
    const initialSettings = {
      platformName: updates.platformName || DEFAULT_PLATFORM_NAME,
      supportEmail: updates.supportEmail || "",
      supportPhone: updates.supportPhone || "",
      currency: updates.currency || DEFAULT_CURRENCY,
      updatedBy: req.user._id,
    };

    // Apply validated notification preferences during creation.
    if (notifications !== undefined) {
      initialSettings.notifications = {
        ...notifications,
      };
    }

    settings = await AdminSettings.create(initialSettings);
  } else {
    /* =========================================
       UPDATE EXISTING SETTINGS
    ========================================= */

    settings = await AdminSettings.findByIdAndUpdate(
      settings._id,
      {
        $set: updates,
      },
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
});
