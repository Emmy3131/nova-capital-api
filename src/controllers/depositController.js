
const crypto = require("crypto");
const mongoose = require("mongoose");

const Deposit = require("../models/DepositModel");
const Wallet = require("../models/WalletModel");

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
   CREATE DEPOSIT REQUEST
===================================================== */

exports.createDepositRequest = async (req, res) => {
  try {
    const { amount } = req.body;

    if (typeof amount !== "string") {
      return res.status(400).json({
        status: "fail",
        message: "Please provide the deposit amount as a string.",
      });
    }

    if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(amount)) {
      return res.status(400).json({
        status: "fail",
        message: "Enter a valid USD amount with up to 2 decimal places.",
      });
    }

    const decimalAmount = mongoose.Types.Decimal128.fromString(amount);

    if (Number(decimalAmount.toString()) <= 0) {
      return res.status(400).json({
        status: "fail",
        message: "Deposit amount must be greater than zero.",
      });
    }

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

    const reference = generateDepositReference();

    const deposit = await Deposit.create({
      investor: req.user._id,
      wallet: wallet._id,
      amount: decimalAmount,
      currency: "USD",
      reference,
      paymentMethod: "bank_transfer",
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
          status: deposit.status,
          createdAt: deposit.createdAt,
        },
        instructions:
          "Your deposit request is pending. Bank transfer instructions will be provided when payment details are configured. Do not send money until official payment instructions are available.",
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
      100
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
      data: {
        deposit,
      },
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

    // Atomic update: only the owner can cancel a pending deposit.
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
      }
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
      data: {
        deposit,
      },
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
===================================================== */

exports.submitPaymentDetails = async (req, res) => {
  try {
    const { id } = req.params;
    const { paymentReference, proofOfPaymentUrl } = req.body;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        status: "fail",
        message: "Invalid deposit ID.",
      });
    }

    if (
      typeof paymentReference !== "string" ||
      paymentReference.trim().length < 3 ||
      paymentReference.trim().length > 150
    ) {
      return res.status(400).json({
        status: "fail",
        message: "Provide a valid payment reference between 3 and 150 characters.",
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

    const updateFields = {
      paymentReference: paymentReference.trim(),
    };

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
      }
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
        message: `Payment details cannot be submitted because this deposit is ${existingDeposit.status}.`,
      });
    }

    return res.status(200).json({
      status: "success",
      message: "Payment details submitted successfully. Your payment is awaiting administrator verification.",
      data: {
        deposit,
      },
    });
  } catch (error) {
    console.error("Submit deposit payment details error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to submit deposit payment details.",
    });
  }
};
