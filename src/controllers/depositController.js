const crypto = require("crypto");
const mongoose = require("mongoose");

const Deposit = require("../models/DepositModel");
const Wallet = require("../models/WalletModel");
const PaymentMethod = require("../models/PaymentMethodModel");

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

   Investors can only see active payment methods.
===================================================== */

exports.getAvailablePaymentMethods = async (req, res) => {
  try {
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
      data: { paymentMethods },
    });
  } catch (error) {
    console.error("Get available payment methods error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve available payment methods.",
    });
  }
};

/* =====================================================
   CREATE DEPOSIT REQUEST
===================================================== */

exports.createDepositRequest = async (req, res) => {
  try {
    const { amount, paymentMethodId } = req.body;

    // Validate amount.
    if (
      typeof amount !== "string" ||
      !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(amount)
    ) {
      return res.status(400).json({
        status: "fail",
        message: "Enter a valid USD amount with up to 2 decimal places.",
      });
    }

    const numericAmount = Number(amount);

    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      return res.status(400).json({
        status: "fail",
        message: "Deposit amount must be greater than zero.",
      });
    }

    // Validate selected payment method ID.
    if (!mongoose.isValidObjectId(paymentMethodId)) {
      return res.status(400).json({
        status: "fail",
        message: "Please select a valid payment method.",
      });
    }

    // Only active payment methods can be selected.
    const paymentMethod = await PaymentMethod.findOne({
      _id: paymentMethodId,
      isActive: true,
    });

    if (!paymentMethod) {
      return res.status(404).json({
        status: "fail",
        message: "This payment method is unavailable.",
      });
    }

    // This platform currently credits USD investor wallets.
    if (paymentMethod.currency !== "USD") {
      return res.status(400).json({
        status: "fail",
        message: "This payment method does not support USD deposits.",
      });
    }

    // Check minimum deposit amount.
    if (
      paymentMethod.minAmount &&
      numericAmount < Number(paymentMethod.minAmount.toString())
    ) {
      return res.status(400).json({
        status: "fail",
        message: `Minimum deposit amount is ${paymentMethod.minAmount.toString()} USD.`,
      });
    }

    // Check maximum deposit amount.
    if (
      paymentMethod.maxAmount &&
      numericAmount > Number(paymentMethod.maxAmount.toString())
    ) {
      return res.status(400).json({
        status: "fail",
        message: `Maximum deposit amount is ${paymentMethod.maxAmount.toString()} USD.`,
      });
    }

    // Find investor wallet.
    const wallet = await Wallet.findOne({
      investor: req.user._id,
    });

    if (!wallet) {
      return res.status(404).json({
        status: "fail",
        message: "Wallet not found. Please access your wallet first.",
      });
    }

    if (wallet.status !== "active") {
      return res.status(403).json({
        status: "fail",
        message: "Your wallet is currently unavailable for deposits.",
      });
    }

    // Create deposit request without crediting the wallet.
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
  } catch (error) {
    console.error("Create deposit request error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to create deposit request.",
    });
  }
};

/* =====================================================
   GET MY DEPOSIT REQUESTS
===================================================== */

exports.getMyDeposits = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);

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
      data: { deposits },
    });
  } catch (error) {
    console.error("Get investor deposits error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve deposit requests.",
    });
  }
};

/* =====================================================
   GET SINGLE INVESTOR DEPOSIT
===================================================== */

exports.getMyDeposit = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        status: "fail",
        message: "Invalid deposit ID.",
      });
    }

    const deposit = await Deposit.findOne({
      _id: id,
      investor: req.user._id,
    }).select("-proofOfPaymentUrl");

    if (!deposit) {
      return res.status(404).json({
        status: "fail",
        message: "Deposit request not found.",
      });
    }

    return res.status(200).json({
      status: "success",
      data: { deposit },
    });
  } catch (error) {
    console.error("Get single investor deposit error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve deposit request.",
    });
  }
};

/* =====================================================
   CANCEL MY PENDING DEPOSIT
===================================================== */

exports.cancelMyDeposit = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        status: "fail",
        message: "Invalid deposit ID.",
      });
    }

    const deposit = await Deposit.findOneAndUpdate(
      {
        _id: id,
        investor: req.user._id,
        status: "pending",
      },
      {
        $set: { status: "cancelled" },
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
        return res.status(404).json({
          status: "fail",
          message: "Deposit request not found.",
        });
      }

      return res.status(400).json({
        status: "fail",
        message: `This deposit cannot be cancelled because its current status is ${existingDeposit.status}.`,
      });
    }

    return res.status(200).json({
      status: "success",
      message: "Your deposit request has been cancelled successfully.",
      data: { deposit },
    });
  } catch (error) {
    console.error("Cancel investor deposit error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to cancel deposit request.",
    });
  }
};

/* =====================================================
   SUBMIT DEPOSIT PAYMENT DETAILS

   Crypto deposits use transactionHash.
   Other payment methods use paymentReference.

   Submission does not verify or credit payment.
===================================================== */

exports.submitPaymentDetails = async (req, res) => {
  try {
    const { id } = req.params;
    const { paymentReference, transactionHash, proofOfPaymentUrl } = req.body;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        status: "fail",
        message: "Invalid deposit ID.",
      });
    }

    const existingDeposit = await Deposit.findOne({
      _id: id,
      investor: req.user._id,
    });

    if (!existingDeposit) {
      return res.status(404).json({
        status: "fail",
        message: "Deposit request not found.",
      });
    }

    if (existingDeposit.status !== "pending") {
      return res.status(400).json({
        status: "fail",
        message: `Payment details cannot be submitted because this deposit is ${existingDeposit.status}.`,
      });
    }

    const isCrypto = existingDeposit.paymentMethod === "crypto";

    const submittedReference = isCrypto
      ? transactionHash || paymentReference
      : paymentReference;

    if (
      typeof submittedReference !== "string" ||
      submittedReference.trim().length < 3 ||
      submittedReference.trim().length > 200
    ) {
      return res.status(400).json({
        status: "fail",
        message: isCrypto
          ? "Please provide a valid cryptocurrency transaction hash."
          : "Provide a valid payment reference between 3 and 150 characters.",
      });
    }

    let validatedProofUrl;

    if (proofOfPaymentUrl !== undefined && proofOfPaymentUrl !== "") {
      if (typeof proofOfPaymentUrl !== "string") {
        return res.status(400).json({
          status: "fail",
          message: "Proof of payment must be a valid HTTPS URL.",
        });
      }

      try {
        const parsedUrl = new URL(proofOfPaymentUrl);

        if (parsedUrl.protocol !== "https:") {
          throw new Error("HTTPS required");
        }

        validatedProofUrl = parsedUrl.toString();
      } catch {
        return res.status(400).json({
          status: "fail",
          message: "Provide a valid HTTPS proof-of-payment URL.",
        });
      }
    }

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
      return res.status(400).json({
        status: "fail",
        message: "This deposit can no longer accept payment details.",
      });
    }

    return res.status(200).json({
      status: "success",
      message:
        "Payment details submitted successfully. Your payment is awaiting administrator verification.",
      data: { deposit },
    });
  } catch (error) {
    console.error("Submit deposit payment details error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to submit deposit payment details.",
    });
  }
};
