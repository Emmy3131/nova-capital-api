
const mongoose = require("mongoose");

const PaymentMethod = require("../models/PaymentMethodModel");
const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =====================================================
   CONSTANTS
===================================================== */

const ALLOWED_TYPES = [
  "crypto",
  "bank_transfer",
  "card",
  "mobile_money",
  "other",
];

const ALLOWED_FIELDS = [
  "name",
  "type",
  "currency",
  "cryptoCurrency",
  "network",
  "walletAddress",
  "qrCodeUrl",
  "bankName",
  "bankAccountName",
  "bankAccountNumber",
  "bankCode",
  "provider",
  "instructions",
  "minAmount",
  "maxAmount",
];

/* =====================================================
   VALIDATE PAYMENT METHOD DATA
===================================================== */

const validatePaymentMethod = (data) => {
  if (!data.name || typeof data.name !== "string" || !data.name.trim()) {
    return "Payment method name is required.";
  }

  if (!ALLOWED_TYPES.includes(data.type)) {
    return "Please provide a valid payment method type.";
  }

  if (!data.currency || typeof data.currency !== "string") {
    return "Payment currency is required.";
  }

  if (data.type === "crypto") {
    if (!data.cryptoCurrency || !data.network || !data.walletAddress) {
      return "Cryptocurrency, network, and wallet address are required for crypto payments.";
    }
  }

  if (data.type === "bank_transfer") {
    if (
      !data.bankName ||
      !data.bankAccountName ||
      !data.bankAccountNumber
    ) {
      return "Bank name, account name, and account number are required for bank transfers.";
    }
  }

  if (data.qrCodeUrl) {
    try {
      const url = new URL(data.qrCodeUrl);

      if (url.protocol !== "https:") {
        return "QR code URL must use HTTPS.";
      }
    } catch {
      return "Please provide a valid QR code URL.";
    }
  }

  return null;
};

/* =====================================================
   PREPARE PAYMENT METHOD DATA
===================================================== */

const preparePaymentMethodData = (body) => {
  const data = {};

  ALLOWED_FIELDS.forEach((field) => {
    if (body[field] !== undefined) {
      data[field] = body[field];
    }
  });

  // Normalize text fields.
  [
    "name",
    "type",
    "currency",
    "cryptoCurrency",
    "network",
    "walletAddress",
    "qrCodeUrl",
    "bankName",
    "bankAccountName",
    "bankAccountNumber",
    "bankCode",
    "provider",
    "instructions",
  ].forEach((field) => {
    if (typeof data[field] === "string") {
      data[field] = data[field].trim();
    }
  });

  // Convert optional amount limits to Decimal128.
  ["minAmount", "maxAmount"].forEach((field) => {
    if (data[field] !== undefined) {
      if (
        typeof data[field] !== "string" ||
        !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(data[field])
      ) {
        throw new AppError(
          `${field} must be a valid amount with up to 2 decimal places.`,
          400
        );
      }

      data[field] = mongoose.Types.Decimal128.fromString(data[field]);
    }
  });

  return data;
};

/* =====================================================
   CREATE PAYMENT METHOD
===================================================== */

exports.createPaymentMethod = catchAsync(async (req, res) => {
  const data = preparePaymentMethodData(req.body);

  const validationError = validatePaymentMethod(data);

  if (validationError) {
    throw new AppError(validationError, 400);
  }

  if (
    data.minAmount &&
    data.maxAmount &&
    Number(data.minAmount.toString()) >
      Number(data.maxAmount.toString())
  ) {
    throw new AppError(
      "Minimum deposit amount cannot exceed maximum deposit amount.",
      400
    );
  }

  const paymentMethod = await PaymentMethod.create({
    ...data,
    isActive:
      req.body.isActive !== undefined
        ? req.body.isActive
        : true,
    createdBy: req.user._id,
    updatedBy: req.user._id,
  });

  return res.status(201).json({
    status: "success",
    message: "Payment method created successfully.",
    data: { paymentMethod },
  });
});

/* =====================================================
   GET ALL PAYMENT METHODS
===================================================== */

exports.getAllPaymentMethods = catchAsync(async (req, res) => {
  const paymentMethods = await PaymentMethod.find()
    .populate("createdBy", "firstName lastName email")
    .populate("updatedBy", "firstName lastName email")
    .sort({ createdAt: -1 });

  return res.status(200).json({
    status: "success",
    results: paymentMethods.length,
    data: { paymentMethods },
  });
});

/* =====================================================
   UPDATE PAYMENT METHOD
===================================================== */

exports.updatePaymentMethod = catchAsync(async (req, res) => {
  const { id } = req.params;

  if (!mongoose.isValidObjectId(id)) {
    throw new AppError("Invalid payment method ID.", 400);
  }

  const paymentMethod = await PaymentMethod.findById(id);

  if (!paymentMethod) {
    throw new AppError("Payment method not found.", 404);
  }

  const updates = preparePaymentMethodData(req.body);

  const updatedData = {
    ...paymentMethod.toObject(),
    ...updates,
  };

  const validationError = validatePaymentMethod(updatedData);

  if (validationError) {
    throw new AppError(validationError, 400);
  }

  const minAmount = updatedData.minAmount
    ? Number(updatedData.minAmount.toString())
    : null;

  const maxAmount = updatedData.maxAmount
    ? Number(updatedData.maxAmount.toString())
    : null;

  if (
    minAmount !== null &&
    maxAmount !== null &&
    minAmount > maxAmount
  ) {
    throw new AppError(
      "Minimum deposit amount cannot exceed maximum deposit amount.",
      400
    );
  }

  Object.assign(paymentMethod, updates);
  paymentMethod.updatedBy = req.user._id;

  await paymentMethod.save();

  return res.status(200).json({
    status: "success",
    message: "Payment method updated successfully.",
    data: { paymentMethod },
  });
});

/* =====================================================
   ACTIVATE / DEACTIVATE PAYMENT METHOD
===================================================== */

exports.updatePaymentMethodStatus = catchAsync(async (req, res) => {
  const { id } = req.params;
  const { isActive } = req.body;

  if (!mongoose.isValidObjectId(id)) {
    throw new AppError("Invalid payment method ID.", 400);
  }

  if (typeof isActive !== "boolean") {
    throw new AppError(
      "isActive must be either true or false.",
      400
    );
  }

  const paymentMethod = await PaymentMethod.findByIdAndUpdate(
    id,
    {
      $set: {
        isActive,
        updatedBy: req.user._id,
      },
    },
    {
      new: true,
      runValidators: true,
    }
  );

  if (!paymentMethod) {
    throw new AppError("Payment method not found.", 404);
  }

  return res.status(200).json({
    status: "success",
    message: `Payment method ${isActive ? "activated" : "deactivated"} successfully.`,
    data: { paymentMethod },
  });
});
