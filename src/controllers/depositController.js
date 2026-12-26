
const crypto = require("crypto");
const mongoose = require("mongoose");

const Deposit = require("../models/DepositModel");
const Wallet = require("../models/WalletModel");
const PaymentMethod = require("../models/PaymentMethodModel");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =====================================================
   GENERATE UNIQUE DEPOSIT REFERENCE
===================================================== */

const generateDepositReference = () => {
  return `NC-DEP-${Date.now()}-${crypto
    .randomBytes(4)
    .toString("hex")
    .toUpperCase()}`;
};

/* =====================================================
   PAYMENT METHOD SNAPSHOT
===================================================== */

const createPaymentMethodSnapshot = (method) => {
  return {
    name: method.name,
    type: method.type,
    currency: method.currency,
    cryptoCurrency: method.cryptoCurrency,
    network: method.network,
    walletAddress: method.walletAddress,
    qrCodeUrl: method.qrCodeUrl,
    bankName: method.bankName,
    bankAccountName: method.bankAccountName,
    bankAccountNumber: method.bankAccountNumber,
    bankCode: method.bankCode,
    provider: method.provider,
    instructions: method.instructions,
  };
};

/* =====================================================
   GET ACTIVE PAYMENT METHODS

   INVESTORS CAN ONLY SEE ACTIVE PAYMENT METHODS.
===================================================== */

exports.getAvailablePaymentMethods = catchAsync(async (req, res) => {
  const paymentMethods = await PaymentMethod.find({
    isActive: true,
  })
    .select(
      "name type currency cryptoCurrency network walletAddress qrCodeUrl bankName bankAccountName bankAccountNumber bankCode provider instructions minAmount maxAmount",
    )
    .sort({ createdAt: -1 })
    .lean();

  return res.status(200).json({
    status: "success",
    results: paymentMethods.length,
    data: {
      paymentMethods,
    },
  });
});

/* =====================================================
   CREATE DEPOSIT REQUEST
===================================================== */

exports.createDepositRequest = catchAsync(async (req, res) => {
  const { amount, paymentMethodId } = req.body || {};

  /* -----------------------------------------------
     VALIDATE DEPOSIT AMOUNT
  ----------------------------------------------- */

  if (
    typeof amount !== "string" ||
    !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(amount)
  ) {
    throw new AppError(
      "Enter a valid USD amount with up to 2 decimal places.",
      400,
    );
  }

  const numericAmount = Number(amount);

  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new AppError(
      "Deposit amount must be greater than zero.",
      400,
    );
  }

  /* -----------------------------------------------
     VALIDATE PAYMENT METHOD ID
  ----------------------------------------------- */

  if (!mongoose.isValidObjectId(paymentMethodId)) {
    throw new AppError(
      "Please select a valid payment method.",
      400,
    );
  }

  /* -----------------------------------------------
     FIND ACTIVE PAYMENT METHOD
  ----------------------------------------------- */

  const paymentMethod = await PaymentMethod.findOne({
    _id: paymentMethodId,
    isActive: true,
  });

  if (!paymentMethod) {
    throw new AppError(
      "This payment method is unavailable.",
      404,
    );
  }

  /* -----------------------------------------------
     VALIDATE PAYMENT CURRENCY
  ----------------------------------------------- */

  if (paymentMethod.currency !== "USD") {
    throw new AppError(
      "This payment method does not support USD deposits.",
      400,
    );
  }

  /* -----------------------------------------------
     CHECK MINIMUM DEPOSIT AMOUNT
  ----------------------------------------------- */

  if (
    paymentMethod.minAmount &&
    numericAmount < Number(paymentMethod.minAmount.toString())
  ) {
    throw new AppError(
      `Minimum deposit amount is ${paymentMethod.minAmount.toString()} USD.`,
      400,
    );
  }

  /* -----------------------------------------------
     CHECK MAXIMUM DEPOSIT AMOUNT
  ----------------------------------------------- */

  if (
    paymentMethod.maxAmount &&
    numericAmount > Number(paymentMethod.maxAmount.toString())
  ) {
    throw new AppError(
      `Maximum deposit amount is ${paymentMethod.maxAmount.toString()} USD.`,
      400,
    );
  }

  /* -----------------------------------------------
     FIND INVESTOR WALLET
  ----------------------------------------------- */

  const wallet = await Wallet.findOne({
    investor: req.user._id,
  });

  if (!wallet) {
    throw new AppError(
      "Wallet not found. Please access your wallet first.",
      404,
    );
  }

  if (wallet.status !== "active") {
    throw new AppError(
      "Your wallet is currently unavailable for deposits.",
      403,
    );
  }

  /* -----------------------------------------------
     CREATE DEPOSIT REQUEST

     DO NOT CREDIT THE WALLET HERE.
     ADMINISTRATOR VERIFICATION IS REQUIRED.
  ----------------------------------------------- */

  const deposit = await Deposit.create({
    investor: req.user._id,
    wallet: wallet._id,
    amount: mongoose.Types.Decimal128.fromString(amount),
    currency: "USD",
    reference: generateDepositReference(),
    paymentMethod: paymentMethod.type,
    paymentMethodId: paymentMethod._id,
    paymentMethodSnapshot: createPaymentMethodSnapshot(paymentMethod),
    status: "pending",
  });

  return res.status(201).json({
    status: "success",
    message: "Your deposit request has been created successfully.",
    data: {
      deposit: {
        id: deposit._id,
        amount: deposit.amount.toString(),
        currency: deposit.currency,
        reference: deposit.reference,
        paymentMethod: deposit.paymentMethod,
        paymentMethodId: deposit.paymentMethodId,
        paymentMethodSnapshot: deposit.paymentMethodSnapshot,
        status: deposit.status,
        createdAt: deposit.createdAt,
      },
    },
  });
});

/* =====================================================
   GET MY DEPOSIT REQUESTS
===================================================== */

exports.getMyDeposits = catchAsync(async (req, res) => {
  const page = Math.max(
    parseInt(req.query.page, 10) || 1,
    1,
  );

  const limit = Math.min(
    Math.max(parseInt(req.query.limit, 10) || 10, 1),
    100,
  );

  const skip = (page - 1) * limit;

  const filter = {
    investor: req.user._id,
  };

  const [deposits, totalDeposits] = await Promise.all([
    Deposit.find(filter)
      .select("-proofOfPaymentUrl")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),

    Deposit.countDocuments(filter),
  ]);

  const totalPages = Math.ceil(totalDeposits / limit);

  return res.status(200).json({
    status: "success",
    results: deposits.length,
    pagination: {
      currentPage: page,
      perPage: limit,
      totalDeposits,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1,
    },
    data: {
      deposits,
    },
  });
});

/* =====================================================
   GET SINGLE INVESTOR DEPOSIT
===================================================== */

exports.getMyDeposit = catchAsync(async (req, res) => {
  const { id } = req.params;

  if (!mongoose.isValidObjectId(id)) {
    throw new AppError("Invalid deposit ID.", 400);
  }

  const deposit = await Deposit.findOne({
    _id: id,
    investor: req.user._id,
  }).select("-proofOfPaymentUrl");

  if (!deposit) {
    throw new AppError(
      "Deposit request not found.",
      404,
    );
  }

  return res.status(200).json({
    status: "success",
    data: {
      deposit,
    },
  });
});

/* =====================================================
   CANCEL MY PENDING DEPOSIT
===================================================== */

exports.cancelMyDeposit = catchAsync(async (req, res) => {
  const { id } = req.params;

  if (!mongoose.isValidObjectId(id)) {
    throw new AppError("Invalid deposit ID.", 400);
  }

  const deposit = await Deposit.findOneAndUpdate(
    {
      _id: id,
      investor: req.user._id,
      status: "pending",
    },
    {
      $set: {
        status: "cancelled",
      },
    },
    {
      new: true,
      runValidators: true,
    },
  ).select("-proofOfPaymentUrl");

  if (!deposit) {
    const existingDeposit = await Deposit.findOne({
      _id: id,
      investor: req.user._id,
    });

    if (!existingDeposit) {
      throw new AppError(
        "Deposit request not found.",
        404,
      );
    }

    throw new AppError(
      `This deposit cannot be cancelled because its current status is ${existingDeposit.status}.`,
      409,
    );
  }

  return res.status(200).json({
    status: "success",
    message: "Your deposit request has been cancelled successfully.",
    data: {
      deposit,
    },
  });
});

/* =====================================================
   SUBMIT DEPOSIT PAYMENT DETAILS

   CRYPTO DEPOSITS USE transactionHash.
   OTHER PAYMENT METHODS USE paymentReference.

   SUBMISSION DOES NOT VERIFY OR CREDIT PAYMENT.
===================================================== */

exports.submitPaymentDetails = catchAsync(async (req, res) => {
  const { id } = req.params;

  const {
    paymentReference,
    transactionHash,
    proofOfPaymentUrl,
  } = req.body || {};

  /* -----------------------------------------------
     VALIDATE DEPOSIT ID
  ----------------------------------------------- */

  if (!mongoose.isValidObjectId(id)) {
    throw new AppError("Invalid deposit ID.", 400);
  }

  /* -----------------------------------------------
     FIND INVESTOR DEPOSIT
  ----------------------------------------------- */

  const existingDeposit = await Deposit.findOne({
    _id: id,
    investor: req.user._id,
  });

  if (!existingDeposit) {
    throw new AppError(
      "Deposit request not found.",
      404,
    );
  }

  /* -----------------------------------------------
     CHECK DEPOSIT STATUS
  ----------------------------------------------- */

  if (existingDeposit.status !== "pending") {
    throw new AppError(
      `Payment details cannot be submitted because this deposit is ${existingDeposit.status}.`,
      409,
    );
  }

  /* -----------------------------------------------
     DETERMINE PAYMENT REFERENCE
  ----------------------------------------------- */

  const isCrypto = existingDeposit.paymentMethod === "crypto";

  const submittedReference = isCrypto
    ? transactionHash || paymentReference
    : paymentReference;

  if (
    typeof submittedReference !== "string" ||
    submittedReference.trim().length < 3 ||
    submittedReference.trim().length > 200
  ) {
    throw new AppError(
      isCrypto
        ? "Please provide a valid cryptocurrency transaction hash."
        : "Provide a valid payment reference between 3 and 150 characters.",
      400,
    );
  }

  /* -----------------------------------------------
     VALIDATE PROOF OF PAYMENT URL
  ----------------------------------------------- */

  let validatedProofUrl;

  if (proofOfPaymentUrl !== undefined && proofOfPaymentUrl !== "") {
    if (typeof proofOfPaymentUrl !== "string") {
      throw new AppError(
        "Proof of payment must be a valid HTTPS URL.",
        400,
      );
    }

    let parsedUrl;

    try {
      parsedUrl = new URL(proofOfPaymentUrl);
    } catch {
      throw new AppError(
        "Provide a valid HTTPS proof-of-payment URL.",
        400,
      );
    }

    if (parsedUrl.protocol !== "https:") {
      throw new AppError(
        "Proof of payment must use HTTPS.",
        400,
      );
    }

    validatedProofUrl = parsedUrl.toString();
  }

  /* -----------------------------------------------
     PREPARE UPDATE FIELDS
  ----------------------------------------------- */

  const updateFields = {};

  if (isCrypto) {
    updateFields.transactionHash = submittedReference.trim();
    updateFields.paymentReference = submittedReference.trim();
  } else {
    updateFields.paymentReference = submittedReference.trim();
  }

  if (validatedProofUrl) {
    updateFields.proofOfPaymentUrl = validatedProofUrl;
  }

  /* -----------------------------------------------
     UPDATE PENDING DEPOSIT

     CONDITIONAL UPDATE PREVENTS CHANGES TO
     DEPOSITS THAT ARE NO LONGER PENDING.
  ----------------------------------------------- */

  const deposit = await Deposit.findOneAndUpdate(
    {
      _id: id,
      investor: req.user._id,
      status: "pending",
    },
    {
      $set: updateFields,
    },
    {
      new: true,
      runValidators: true,
    },
  ).select("-proofOfPaymentUrl");

  if (!deposit) {
    throw new AppError(
      "This deposit can no longer accept payment details.",
      409,
    );
  }

  return res.status(200).json({
    status: "success",
    message:
      "Payment details submitted successfully. Your payment is awaiting administrator verification.",
    data: {
      deposit,
    },
  });
});
