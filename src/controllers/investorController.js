const User = require("../models/UserModel");
const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =========================================
   GET INVESTOR PROFILE
========================================= */

exports.getMyProfile = catchAsync(async (req, res) => {
  const investor = await User.findById(req.user._id);

  if (!investor) {
    throw new AppError("Investor account not found.", 404);
  }

  if (investor.role !== "investor") {
    throw new AppError(
      "This endpoint is only available to investors.",
      403
    );
  }

  return res.status(200).json({
    status: "success",
    message: "Investor profile retrieved successfully.",
    data: {
      investor,
    },
  });
});


/* =========================================
   GET INVESTOR SETTINGS
========================================= */

exports.getMySettings = catchAsync(async (req, res) => {
  const investor = await User.findById(req.user._id);

  if (!investor) {
    throw new AppError("Investor account not found.", 404);
  }

  if (investor.role !== "investor") {
    throw new AppError(
      "This endpoint is only available to investors.",
      403
    );
  }

  return res.status(200).json({
    status: "success",
    message: "Investor settings retrieved successfully.",
    data: {
      settings: investor.settings,
    },
  });
});


/* =========================================
   UPDATE INVESTOR SETTINGS
========================================= */

exports.updateMySettings = catchAsync(async (req, res) => {
  const investor = await User.findById(req.user._id);

  if (!investor) {
    throw new AppError("Investor account not found.", 404);
  }

  if (investor.role !== "investor") {
    throw new AppError(
      "This endpoint is only available to investors.",
      403
    );
  }

  const settings = req.body.settings;

  if (
    !settings ||
    typeof settings !== "object" ||
    Array.isArray(settings)
  ) {
    throw new AppError("Please provide valid settings.", 400);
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
    throw new AppError(
      `Unsupported settings: ${invalidFields.join(", ")}`,
      400
    );
  }

  if (Object.keys(settings).length === 0) {
    throw new AppError(
      "No settings were provided for update.",
      400
    );
  }

  for (const key of booleanSettings) {
    if (
      Object.prototype.hasOwnProperty.call(settings, key) &&
      typeof settings[key] !== "boolean"
    ) {
      throw new AppError(
        `${key} must be true or false.`,
        400
      );
    }
  }

  if (
    settings.language !== undefined &&
    settings.language !== "English"
  ) {
    throw new AppError("Unsupported language.", 400);
  }

  if (
    settings.currency !== undefined &&
    settings.currency !== "USD"
  ) {
    throw new AppError("Unsupported currency.", 400);
  }

  if (
    settings.profileVisibility !== undefined &&
    !["private", "public"].includes(settings.profileVisibility)
  ) {
    throw new AppError(
      "Invalid profile visibility setting.",
      400
    );
  }

  if (
    settings.timezone !== undefined &&
    (
      typeof settings.timezone !== "string" ||
      settings.timezone.trim().length === 0 ||
      settings.timezone.length > 100
    )
  ) {
    throw new AppError(
      "Please provide a valid timezone.",
      400
    );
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
});
