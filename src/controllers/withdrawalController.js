const mongoose = require("mongoose");

const Wallet = require("../models/WalletModel");
const Withdrawal = require("../models/WithdrawalModel");
const WalletTransaction = require("../models/WalletTransactionModel");

/* =====================================================
   MONEY HELPERS
   USE INTEGER CENTS
===================================================== */

const parseCents = (value) => {
  const amount = String(value);

  if (!/^\d+(\.\d{1,2})?$/.test(amount)) {
    throw new Error("Invalid monetary amount.");
  }

  const [whole, fraction = ""] = amount.split(".");

  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
};

const formatCents = (cents) => {
  const whole = cents / 100n;
  const fraction = (cents % 100n).toString().padStart(2, "0");

  return `${whole}.${fraction}`;
};

/* =====================================================
   MASK BANK ACCOUNT NUMBER
===================================================== */

const maskAccountNumber = (accountNumber) => {
  if (!accountNumber) return null;

  const account = String(accountNumber);

  return `••••${account.slice(-4)}`;
};

/* =====================================================
   SAFE WITHDRAWAL RESPONSE
   NEVER EXPOSE FULL BANK ACCOUNT NUMBER
===================================================== */

const formatWithdrawalResponse = (withdrawal) => {
  return {
    id: withdrawal._id,
    reference: withdrawal.reference,
    amount: withdrawal.amount.toString(),
    currency: withdrawal.currency,
    paymentMethod: withdrawal.paymentMethod,

    bankDetails: {
      accountName: withdrawal.bankDetails?.accountName,
      accountNumber: maskAccountNumber(withdrawal.bankDetails?.accountNumber),
      bankName: withdrawal.bankDetails?.bankName,
      bankCountry: withdrawal.bankDetails?.bankCountry,
    },

    status: withdrawal.status,
    adminNote: withdrawal.adminNote || "",
    failureReason: withdrawal.failureReason || "",
    payoutReference: withdrawal.payoutReference || null,

    reservedAt: withdrawal.reservedAt,
    releasedAt: withdrawal.releasedAt,
    reviewedAt: withdrawal.reviewedAt,
    processedAt: withdrawal.processedAt,

    createdAt: withdrawal.createdAt,
    updatedAt: withdrawal.updatedAt,
  };
};

/* =====================================================
   CREATE WITHDRAWAL REQUEST
   RESERVE FUNDS ATOMICALLY
===================================================== */

exports.createWithdrawal = async (req, res) => {
  const { amount, bankDetails } = req.body;

  if (typeof amount !== "string") {
    return res.status(400).json({
      status: "fail",
      message: "Amount must be provided as a decimal string.",
    });
  }

  if (
    !bankDetails ||
    typeof bankDetails !== "object" ||
    Array.isArray(bankDetails)
  ) {
    return res.status(400).json({
      status: "fail",
      message: "Valid bank details are required.",
    });
  }

  const { accountName, accountNumber, bankName, bankCountry } = bankDetails;

  if (
    typeof accountName !== "string" ||
    typeof accountNumber !== "string" ||
    typeof bankName !== "string" ||
    typeof bankCountry !== "string" ||
    !accountName.trim() ||
    !bankName.trim() ||
    !bankCountry.trim() ||
    !/^\d{6,34}$/.test(accountNumber.trim())
  ) {
    return res.status(400).json({
      status: "fail",
      message:
        "Provide valid account name, account number, bank name and bank country.",
    });
  }

  let amountCents;

  try {
    amountCents = parseCents(amount);

    if (amountCents <= 0n) {
      return res.status(400).json({
        status: "fail",
        message: "Withdrawal amount must be greater than zero.",
      });
    }
  } catch (error) {
    return res.status(400).json({
      status: "fail",
      message:
        "Enter a valid withdrawal amount with no more than 2 decimal places.",
    });
  }

  const session = await mongoose.startSession();

  let withdrawalResult;

  try {
    await session.withTransaction(async () => {
      const investorId = req.user._id;

      const wallet = await Wallet.findOne({
        investor: investorId,
      }).session(session);

      if (!wallet) {
        const error = new Error("Investor wallet not found.");
        error.statusCode = 404;
        throw error;
      }

      if (wallet.status !== "active") {
        const error = new Error(
          "Your wallet is frozen. Contact support before requesting a withdrawal.",
        );
        error.statusCode = 409;
        throw error;
      }

      if (wallet.currency !== "USD") {
        const error = new Error("Only USD withdrawals are supported.");
        error.statusCode = 400;
        throw error;
      }

      const balanceBeforeCents = parseCents(wallet.balance.toString());

      const reservedBeforeCents = wallet.reservedBalance
        ? parseCents(wallet.reservedBalance.toString())
        : 0n;

      if (reservedBeforeCents > balanceBeforeCents) {
        const error = new Error(
          "Wallet reserved balance is invalid. Please contact support.",
        );
        error.statusCode = 409;
        throw error;
      }

      const availableBeforeCents = balanceBeforeCents - reservedBeforeCents;

      if (amountCents > availableBeforeCents) {
        const error = new Error(
          "Insufficient available wallet balance for this withdrawal.",
        );
        error.statusCode = 400;
        throw error;
      }

      const reservedAfterCents = reservedBeforeCents + amountCents;

      const availableAfterCents = balanceBeforeCents - reservedAfterCents;

      const balance = formatCents(balanceBeforeCents);
      const reservedBefore = formatCents(reservedBeforeCents);
      const reservedAfter = formatCents(reservedAfterCents);
      const availableBefore = formatCents(availableBeforeCents);
      const availableAfter = formatCents(availableAfterCents);
      const withdrawalAmount = formatCents(amountCents);

      // Reserve funds without reducing total wallet balance.
      const updatedWallet = await Wallet.findOneAndUpdate(
        {
          _id: wallet._id,
          investor: investorId,
          status: "active",
          balance: wallet.balance,
          reservedBalance: wallet.reservedBalance,
        },
        {
          $set: {
            reservedBalance:
              mongoose.Types.Decimal128.fromString(reservedAfter),
          },
        },
        {
          new: true,
          runValidators: true,
          session,
        },
      );

      if (!updatedWallet) {
        const error = new Error(
          "Wallet changed while processing your request. Please try again.",
        );
        error.statusCode = 409;
        throw error;
      }

      // Create the withdrawal request.
      const [withdrawal] = await Withdrawal.create(
        [
          {
            investor: investorId,
            wallet: wallet._id,
            amount: mongoose.Types.Decimal128.fromString(withdrawalAmount),
            currency: "USD",
            paymentMethod: "bank_transfer",
            bankDetails: {
              accountName: accountName.trim(),
              accountNumber: accountNumber.trim(),
              bankName: bankName.trim(),
              bankCountry: bankCountry.trim(),
            },
            status: "pending",
            reservedAt: new Date(),
          },
        ],
        { session },
      );

      // Record the reservation in the wallet transaction ledger.
      const [transaction] = await WalletTransaction.create(
        [
          {
            investor: investorId,
            wallet: wallet._id,
            type: "withdrawal_reservation",
            amount: mongoose.Types.Decimal128.fromString(withdrawalAmount),
            currency: "USD",
            direction: "debit",
            status: "completed",
            reference: `NC-WDR-${withdrawal.reference}`,
            description: "Funds reserved for withdrawal request.",
            balanceBefore: mongoose.Types.Decimal128.fromString(balance),
            balanceAfter: mongoose.Types.Decimal128.fromString(balance),
            metadata: {
              withdrawalId: withdrawal._id,
              withdrawalReference: withdrawal.reference,
              reservedBefore,
              reservedAfter,
              availableBefore,
              availableAfter,
            },
          },
        ],
        { session },
      );

      withdrawalResult = {
        withdrawal: formatWithdrawalResponse(withdrawal),
        wallet: {
          balance,
          reservedBalance: reservedAfter,
          availableBalance: availableAfter,
        },
        transaction: {
          id: transaction._id,
          reference: transaction.reference,
          type: transaction.type,
          status: transaction.status,
        },
      };
    });

    return res.status(201).json({
      status: "success",
      message:
        "Withdrawal request submitted successfully. Your funds have been reserved.",
      data: withdrawalResult,
    });
  } catch (error) {
    console.error("Create withdrawal error:", error);

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        status: "fail",
        message: error.message,
      });
    }

    if (error.code === 11000) {
      return res.status(409).json({
        status: "fail",
        message:
          "A duplicate transaction reference was detected. Please try again.",
      });
    }

    return res.status(500).json({
      status: "error",
      message:
        "Unable to submit withdrawal request. No partial changes were committed.",
    });
  } finally {
    await session.endSession();
  }
};

/* =====================================================
   GET MY WITHDRAWAL HISTORY
   PAGINATION SUPPORTED
===================================================== */

exports.getMyWithdrawals = async (req, res) => {
  try {
    const currentPage = Math.max(parseInt(req.query.page, 10) || 1, 1);

    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 10, 1),
      50,
    );

    const skip = (currentPage - 1) * limit;

    // Always restrict results to the authenticated investor.
    const filter = {
      investor: req.user._id,
    };

    const [withdrawals, totalWithdrawals] = await Promise.all([
      Withdrawal.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),

      Withdrawal.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(totalWithdrawals / limit);

    return res.status(200).json({
      status: "success",
      results: withdrawals.length,
      pagination: {
        currentPage,
        limit,
        totalWithdrawals,
        totalPages,
        hasNextPage: currentPage < totalPages,
        hasPreviousPage: currentPage > 1,
      },
      data: {
        withdrawals: withdrawals.map(formatWithdrawalResponse),
      },
    });
  } catch (error) {
    console.error("Get investor withdrawals error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve your withdrawal history.",
    });
  }
};

/* =====================================================
   GET ONE OF MY WITHDRAWAL REQUESTS
   INVESTOR OWNERSHIP REQUIRED
===================================================== */

exports.getMyWithdrawal = async (req, res) => {
  try {
    const { withdrawalId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(withdrawalId)) {
      return res.status(400).json({
        status: "fail",
        message: "Invalid withdrawal ID.",
      });
    }

    // Match both the withdrawal ID and authenticated investor ID.
    const withdrawal = await Withdrawal.findOne({
      _id: withdrawalId,
      investor: req.user._id,
    }).lean();

    if (!withdrawal) {
      return res.status(404).json({
        status: "fail",
        message: "Withdrawal request not found.",
      });
    }

    return res.status(200).json({
      status: "success",
      data: {
        withdrawal: formatWithdrawalResponse(withdrawal),
      },
    });
  } catch (error) {
    console.error("Get investor withdrawal error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve this withdrawal request.",
    });
  }
};

/* =====================================================
   CANCEL MY WITHDRAWAL
   RELEASE RESERVED FUNDS ATOMICALLY
===================================================== */

exports.cancelMyWithdrawal = async (req, res) => {
  const { withdrawalId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(withdrawalId)) {
    return res.status(400).json({
      status: "fail",
      message: "Invalid withdrawal ID.",
    });
  }

  const session = await mongoose.startSession();

  let cancellationResult;

  try {
    await session.withTransaction(async () => {
      const investorId = req.user._id;

      // Find only a pending withdrawal belonging to this investor.
      const withdrawal = await Withdrawal.findOne({
        _id: withdrawalId,
        investor: investorId,
      }).session(session);

      if (!withdrawal) {
        const error = new Error("Withdrawal request not found.");
        error.statusCode = 404;
        throw error;
      }

      if (withdrawal.status !== "pending") {
        const error = new Error(
          "Only pending withdrawal requests can be cancelled.",
        );
        error.statusCode = 409;
        throw error;
      }

      const wallet = await Wallet.findOne({
        _id: withdrawal.wallet,
        investor: investorId,
      }).session(session);

      if (!wallet) {
        const error = new Error("Investor wallet not found.");
        error.statusCode = 404;
        throw error;
      }

      const withdrawalAmountCents = parseCents(withdrawal.amount.toString());

      const balanceBeforeCents = parseCents(wallet.balance.toString());

      const reservedBeforeCents = wallet.reservedBalance
        ? parseCents(wallet.reservedBalance.toString())
        : 0n;

      if (reservedBeforeCents < withdrawalAmountCents) {
        const error = new Error(
          "Reserved wallet balance is insufficient to release this withdrawal. Please contact support.",
        );
        error.statusCode = 409;
        throw error;
      }

      const reservedAfterCents = reservedBeforeCents - withdrawalAmountCents;

      const availableBeforeCents = balanceBeforeCents - reservedBeforeCents;

      const availableAfterCents = balanceBeforeCents - reservedAfterCents;

      const balance = formatCents(balanceBeforeCents);
      const reservedBefore = formatCents(reservedBeforeCents);
      const reservedAfter = formatCents(reservedAfterCents);
      const availableBefore = formatCents(availableBeforeCents);
      const availableAfter = formatCents(availableAfterCents);
      const withdrawalAmount = formatCents(withdrawalAmountCents);

      // Release the reserved funds without changing total balance.
      const updatedWallet = await Wallet.findOneAndUpdate(
        {
          _id: wallet._id,
          investor: investorId,
          balance: wallet.balance,
          reservedBalance: wallet.reservedBalance,
        },
        {
          $set: {
            reservedBalance:
              mongoose.Types.Decimal128.fromString(reservedAfter),
          },
        },
        {
          new: true,
          runValidators: true,
          session,
        },
      );

      if (!updatedWallet) {
        const error = new Error(
          "Wallet changed while cancelling this withdrawal. Please try again.",
        );
        error.statusCode = 409;
        throw error;
      }

      // Change the withdrawal status only if it is still pending.
      const updatedWithdrawal = await Withdrawal.findOneAndUpdate(
        {
          _id: withdrawal._id,
          investor: investorId,
          status: "pending",
        },
        {
          $set: {
            status: "cancelled",
            releasedAt: new Date(),
          },
        },
        {
          new: true,
          runValidators: true,
          session,
        },
      );

      if (!updatedWithdrawal) {
        const error = new Error(
          "This withdrawal has already been updated and cannot be cancelled.",
        );
        error.statusCode = 409;
        throw error;
      }

      // Record the release in the wallet transaction ledger.
      const [transaction] = await WalletTransaction.create(
        [
          {
            investor: investorId,
            wallet: wallet._id,
            type: "withdrawal_release",
            amount: mongoose.Types.Decimal128.fromString(withdrawalAmount),
            currency: "USD",
            direction: "credit",
            status: "completed",
            reference: `NC-WDRL-${withdrawal.reference}`,
            description:
              "Reserved funds released after investor cancelled withdrawal.",
            balanceBefore: mongoose.Types.Decimal128.fromString(balance),
            balanceAfter: mongoose.Types.Decimal128.fromString(balance),
            metadata: {
              withdrawalId: withdrawal._id,
              withdrawalReference: withdrawal.reference,
              reservedBefore,
              reservedAfter,
              availableBefore,
              availableAfter,
            },
          },
        ],
        { session },
      );

      cancellationResult = {
        withdrawal: formatWithdrawalResponse(updatedWithdrawal),
        wallet: {
          balance,
          reservedBalance: reservedAfter,
          availableBalance: availableAfter,
        },
        transaction: {
          id: transaction._id,
          reference: transaction.reference,
          type: transaction.type,
          status: transaction.status,
        },
      };
    });

    return res.status(200).json({
      status: "success",
      message:
        "Withdrawal request cancelled successfully. Reserved funds have been released.",
      data: cancellationResult,
    });
  } catch (error) {
    console.error("Cancel withdrawal error:", error);

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        status: "fail",
        message: error.message,
      });
    }

    if (error.code === 11000) {
      return res.status(409).json({
        status: "fail",
        message:
          "A duplicate transaction reference was detected. Please contact support.",
      });
    }

    return res.status(500).json({
      status: "error",
      message:
        "Unable to cancel withdrawal request. No partial changes were committed.",
    });
  } finally {
    await session.endSession();
  }
};
