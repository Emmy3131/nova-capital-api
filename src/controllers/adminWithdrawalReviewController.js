const mongoose = require("mongoose");

const Wallet = require("../models/WalletModel");
const Withdrawal = require("../models/WithdrawalModel");
const WalletTransaction = require("../models/WalletTransactionModel");

const logAdminActivity = require("../utils/adminActivityLogger");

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
   START WITHDRAWAL REVIEW
===================================================== */

exports.startWithdrawalReview = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({
      status: "error",
      message: "Invalid withdrawal ID.",
    });
  }

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const withdrawal = await Withdrawal.findOneAndUpdate(
        {
          _id: id,
          status: "pending",
        },
        {
          $set: {
            status: "under_review",
            reviewedBy: req.user._id,
            reviewedAt: new Date(),
            adminNote: "Withdrawal request is under review.",
          },
        },
        {
          new: true,
          runValidators: true,
          session,
        },
      );

      if (!withdrawal) {
        const existingWithdrawal =
          await Withdrawal.findById(id).session(session);

        if (!existingWithdrawal) {
          const error = new Error("Withdrawal request not found.");
          error.code = "WITHDRAWAL_NOT_FOUND";
          throw error;
        }

        const error = new Error(
          `This withdrawal cannot enter review because its current status is ${existingWithdrawal.status}.`,
        );

        error.code = "INVALID_WITHDRAWAL_STATUS";
        throw error;
      }

      await logAdminActivity({
        req,
        action: "review_withdrawal",
        resourceType: "withdrawal",
        resourceId: withdrawal._id,
        description: `Administrator started reviewing withdrawal ${withdrawal.reference}.`,
        changes: [
          {
            field: "status",
            oldValue: "pending",
            newValue: "under_review",
          },
        ],
        session,
      });
    });

    const updatedWithdrawal = await Withdrawal.findById(id)
      .populate("investor", "firstName lastName email")
      .populate("wallet", "currency balance reservedBalance")
      .populate("reviewedBy", "firstName lastName email")
      .populate("approvedBy", "firstName lastName email")
      .populate("processedBy", "firstName lastName email");

    if (!updatedWithdrawal) {
      return res.status(404).json({
        status: "error",
        message: "Withdrawal request not found.",
      });
    }

    updatedWithdrawal.bankDetails.accountNumber = maskAccountNumber(
      updatedWithdrawal.bankDetails.accountNumber,
    );

    return res.status(200).json({
      status: "success",
      message: "Withdrawal successfully moved to under review.",
      data: {
        withdrawal: updatedWithdrawal,
      },
    });
  } catch (error) {
    if (error.code === "WITHDRAWAL_NOT_FOUND") {
      return res.status(404).json({
        status: "error",
        message: error.message,
      });
    }

    if (error.code === "INVALID_WITHDRAWAL_STATUS") {
      return res.status(409).json({
        status: "error",
        message: error.message,
      });
    }

    console.error("Start Withdrawal Review Error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to start withdrawal review.",
    });
  } finally {
    await session.endSession();
  }
};

/* =====================================================
   REJECT WITHDRAWAL
   RELEASE RESERVED FUNDS ATOMICALLY
===================================================== */

exports.rejectWithdrawal = async (req, res) => {
  const { id } = req.params;
  const { failureReason } = req.body || {};

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({
      status: "error",
      message: "Invalid withdrawal ID.",
    });
  }

  if (typeof failureReason !== "string" || !failureReason.trim()) {
    return res.status(400).json({
      status: "error",
      message: "Please provide a reason for rejecting this withdrawal.",
    });
  }

  if (failureReason.trim().length > 500) {
    return res.status(400).json({
      status: "error",
      message: "Rejection reason cannot exceed 500 characters.",
    });
  }

  const session = await mongoose.startSession();

  let rejectionResult;

  try {
    await session.withTransaction(async () => {
      const withdrawal = await Withdrawal.findById(id).session(session);

      if (!withdrawal) {
        const error = new Error("Withdrawal request not found.");
        error.statusCode = 404;
        throw error;
      }

      if (!["pending", "under_review"].includes(withdrawal.status)) {
        const error = new Error(
          `This withdrawal cannot be rejected because its current status is ${withdrawal.status}.`,
        );

        error.statusCode = 409;
        throw error;
      }

      if (withdrawal.releasedAt) {
        const error = new Error(
          "Funds have already been released for this withdrawal.",
        );

        error.statusCode = 409;
        throw error;
      }

      const wallet = await Wallet.findOne({
        _id: withdrawal.wallet,
        investor: withdrawal.investor,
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

      if (
        reservedBeforeCents > balanceBeforeCents ||
        reservedBeforeCents < withdrawalAmountCents
      ) {
        const error = new Error(
          "Reserved wallet balance is insufficient or invalid. Please investigate this wallet before rejecting the withdrawal.",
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

      const updatedWallet = await Wallet.findOneAndUpdate(
        {
          _id: wallet._id,
          investor: withdrawal.investor,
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
          "Wallet changed while processing this rejection. Please try again.",
        );

        error.statusCode = 409;
        throw error;
      }

      const previousStatus = withdrawal.status;
      const rejectionDate = new Date();

      const updatedWithdrawal = await Withdrawal.findOneAndUpdate(
        {
          _id: withdrawal._id,
          status: {
            $in: ["pending", "under_review"],
          },
          releasedAt: null,
        },
        {
          $set: {
            status: "rejected",
            reviewedBy: req.user._id,
            reviewedAt: rejectionDate,
            failureReason: failureReason.trim(),
            releasedAt: rejectionDate,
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
          "This withdrawal has already been updated or its funds have already been released.",
        );

        error.statusCode = 409;
        throw error;
      }

      const [transaction] = await WalletTransaction.create(
        [
          {
            investor: withdrawal.investor,
            wallet: wallet._id,
            type: "withdrawal_release",
            amount: mongoose.Types.Decimal128.fromString(withdrawalAmount),
            currency: "USD",
            direction: "credit",
            status: "completed",
            reference: `NC-WDRL-${withdrawal.reference}`,
            description:
              "Reserved funds released after administrator rejected withdrawal.",
            balanceBefore: mongoose.Types.Decimal128.fromString(balance),
            balanceAfter: mongoose.Types.Decimal128.fromString(balance),
            metadata: {
              withdrawalId: withdrawal._id,
              withdrawalReference: withdrawal.reference,
              reservedBefore,
              reservedAfter,
              availableBefore,
              availableAfter,
              rejectionReason: failureReason.trim(),
            },
          },
        ],
        { session },
      );

      await logAdminActivity({
        req,
        action: "reject_withdrawal",
        resourceType: "withdrawal",
        resourceId: withdrawal._id,
        description: `Administrator rejected withdrawal ${withdrawal.reference}.`,
        changes: [
          {
            field: "status",
            oldValue: previousStatus,
            newValue: "rejected",
          },
          {
            field: "failureReason",
            newValue: failureReason.trim(),
          },
          {
            field: "reservedBalance",
            oldValue: reservedBefore,
            newValue: reservedAfter,
          },
        ],
        session,
      });

      rejectionResult = {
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

    const updatedWithdrawal = await Withdrawal.findById(id)
      .populate("investor", "firstName lastName email")
      .populate("wallet", "currency balance reservedBalance")
      .populate("reviewedBy", "firstName lastName email")
      .populate("approvedBy", "firstName lastName email")
      .populate("processedBy", "firstName lastName email");

    if (!updatedWithdrawal) {
      return res.status(404).json({
        status: "error",
        message: "Withdrawal request not found.",
      });
    }

    updatedWithdrawal.bankDetails.accountNumber = maskAccountNumber(
      updatedWithdrawal.bankDetails.accountNumber,
    );

    return res.status(200).json({
      status: "success",
      message:
        "Withdrawal rejected successfully. Reserved funds have been released.",
      data: {
        withdrawal: updatedWithdrawal,
        wallet: rejectionResult.wallet,
        transaction: rejectionResult.transaction,
      },
    });
  } catch (error) {
    console.error("Reject Withdrawal Error:", error);

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        status: "error",
        message: error.message,
      });
    }

    if (error.code === 11000) {
      return res.status(409).json({
        status: "error",
        message:
          "A duplicate transaction reference was detected. Please investigate before retrying.",
      });
    }

    return res.status(500).json({
      status: "error",
      message:
        "Unable to reject withdrawal. No partial changes were committed.",
    });
  } finally {
    await session.endSession();
  }
};

/* =====================================================
   APPROVE WITHDRAWAL
   KEEP RESERVED FUNDS UNCHANGED
===================================================== */

exports.approveWithdrawal = async (req, res) => {
  const { id } = req.params;
  const { adminNote } = req.body || {};

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({
      status: "error",
      message: "Invalid withdrawal ID.",
    });
  }

  if (
    adminNote !== undefined &&
    (typeof adminNote !== "string" || adminNote.trim().length > 500)
  ) {
    return res.status(400).json({
      status: "error",
      message: "Admin note must be text and cannot exceed 500 characters.",
    });
  }

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const approvalDate = new Date();

      // Only withdrawals under review can be approved.
      // Released funds can never be approved.
      const withdrawal = await Withdrawal.findOneAndUpdate(
        {
          _id: id,
          status: "under_review",
          releasedAt: null,
        },
        {
          $set: {
            status: "approved",
            approvedBy: req.user._id,
            approvedAt: approvalDate,
            ...(adminNote !== undefined ? { adminNote: adminNote.trim() } : {}),
          },
        },
        {
          new: true,
          runValidators: true,
          session,
        },
      );

      if (!withdrawal) {
        const existingWithdrawal =
          await Withdrawal.findById(id).session(session);

        if (!existingWithdrawal) {
          const error = new Error("Withdrawal request not found.");
          error.statusCode = 404;
          throw error;
        }

        const error = new Error(
          `This withdrawal cannot be approved because its current status is ${existingWithdrawal.status}. Only withdrawals under review can be approved.`,
        );

        error.statusCode = 409;
        throw error;
      }

      // Approval does not debit or release wallet funds.
      // The original reservation remains in place.

      await logAdminActivity({
        req,
        action: "approve_withdrawal",
        resourceType: "withdrawal",
        resourceId: withdrawal._id,
        description: `Administrator approved withdrawal ${withdrawal.reference}. Reserved funds remain held pending payout.`,
        changes: [
          {
            field: "status",
            oldValue: "under_review",
            newValue: "approved",
          },
          {
            field: "approvedBy",
            newValue: String(req.user._id),
          },
          {
            field: "approvedAt",
            newValue: approvalDate.toISOString(),
          },
          ...(adminNote !== undefined
            ? [
                {
                  field: "adminNote",
                  newValue: adminNote.trim(),
                },
              ]
            : []),
        ],
        session,
      });
    });

    const updatedWithdrawal = await Withdrawal.findById(id)
      .populate("investor", "firstName lastName email")
      .populate("wallet", "currency balance reservedBalance")
      .populate("reviewedBy", "firstName lastName email")
      .populate("approvedBy", "firstName lastName email")
      .populate("processedBy", "firstName lastName email");

    if (!updatedWithdrawal) {
      return res.status(404).json({
        status: "error",
        message: "Withdrawal request not found.",
      });
    }

    // Never expose the full bank account number.
    updatedWithdrawal.bankDetails.accountNumber = maskAccountNumber(
      updatedWithdrawal.bankDetails.accountNumber,
    );

    return res.status(200).json({
      status: "success",
      message:
        "Withdrawal approved successfully. Reserved funds remain unchanged.",
      data: {
        withdrawal: updatedWithdrawal,
      },
    });
  } catch (error) {
    console.error("Approve Withdrawal Error:", error);

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        status: "error",
        message: error.message,
      });
    }

    return res.status(500).json({
      status: "error",
      message:
        "Unable to approve withdrawal. No partial changes were committed.",
    });
  } finally {
    await session.endSession();
  }
};

/* =====================================================
   PROCESS APPROVED WITHDRAWAL
   INITIATE MANUAL PAYOUT WORKFLOW
===================================================== */

exports.processWithdrawal = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({
      status: "error",
      message: "Invalid withdrawal ID.",
    });
  }

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const processingDate = new Date();

      // Only approved withdrawals can enter processing.
      const withdrawal = await Withdrawal.findOneAndUpdate(
        {
          _id: id,
          status: "approved",
          releasedAt: null,
        },
        {
          $set: {
            status: "processing",
            processedBy: req.user._id,
            processedAt: processingDate,
          },
        },
        {
          new: true,
          runValidators: true,
          session,
        },
      );

      if (!withdrawal) {
        const existingWithdrawal =
          await Withdrawal.findById(id).session(session);

        if (!existingWithdrawal) {
          const error = new Error("Withdrawal request not found.");
          error.statusCode = 404;
          throw error;
        }

        const error = new Error(
          `This withdrawal cannot enter processing because its current status is ${existingWithdrawal.status}. Only approved withdrawals can be processed.`,
        );

        error.statusCode = 409;
        throw error;
      }

      // Record the processing action in the same transaction.
      await logAdminActivity({
        req,
        action: "process_withdrawal",
        resourceType: "withdrawal",
        resourceId: withdrawal._id,
        description: `Administrator initiated payout processing for withdrawal ${withdrawal.reference}.`,
        changes: [
          {
            field: "status",
            oldValue: "approved",
            newValue: "processing",
          },
          {
            field: "processedBy",
            newValue: String(req.user._id),
          },
          {
            field: "processedAt",
            newValue: processingDate.toISOString(),
          },
        ],
        session,
      });
    });

    // Retrieve the committed withdrawal.
    const updatedWithdrawal = await Withdrawal.findById(id)
      .populate("investor", "firstName lastName email")
      .populate("wallet", "currency balance reservedBalance")
      .populate("reviewedBy", "firstName lastName email")
      .populate("approvedBy", "firstName lastName email")
      .populate("processedBy", "firstName lastName email");

    if (!updatedWithdrawal) {
      return res.status(404).json({
        status: "error",
        message: "Withdrawal request not found.",
      });
    }

    // Never expose the full bank account number.
    updatedWithdrawal.bankDetails.accountNumber = maskAccountNumber(
      updatedWithdrawal.bankDetails.accountNumber,
    );

    return res.status(200).json({
      status: "success",
      message:
        "Withdrawal successfully moved to processing. Manual payout is still pending.",
      data: {
        withdrawal: updatedWithdrawal,
      },
    });
  } catch (error) {
    console.error("Process Withdrawal Error:", error);

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        status: "error",
        message: error.message,
      });
    }

    return res.status(500).json({
      status: "error",
      message:
        "Unable to initiate withdrawal processing. No partial changes were committed.",
    });
  } finally {
    await session.endSession();
  }
};

/* =====================================================
   COMPLETE WITHDRAWAL PAYOUT
   DEBIT WALLET AND RELEASE RESERVED FUNDS ATOMICALLY
===================================================== */

exports.completeWithdrawal = async (req, res) => {
  const { id } = req.params;
  const { payoutReference } = req.body || {};

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({
      status: "error",
      message: "Invalid withdrawal ID.",
    });
  }

  if (typeof payoutReference !== "string" || !payoutReference.trim()) {
    return res.status(400).json({
      status: "error",
      message: "A verified bank payout reference is required.",
    });
  }

  const cleanPayoutReference = payoutReference.trim();

  if (cleanPayoutReference.length > 150) {
    return res.status(400).json({
      status: "error",
      message: "Payout reference cannot exceed 150 characters.",
    });
  }

  const session = await mongoose.startSession();

  let completionResult;

  try {
    await session.withTransaction(async () => {
      // Find the withdrawal.
      const withdrawal = await Withdrawal.findById(id).session(session);

      if (!withdrawal) {
        const error = new Error("Withdrawal request not found.");
        error.statusCode = 404;
        throw error;
      }

      // Only processing withdrawals can be completed.
      if (withdrawal.status !== "processing") {
        const error = new Error(
          `This withdrawal cannot be completed because its current status is ${withdrawal.status}. Only processing withdrawals can be completed.`,
        );

        error.statusCode = 409;
        throw error;
      }

      // Prevent duplicate completion.
      if (withdrawal.completedAt || withdrawal.releasedAt) {
        const error = new Error(
          "This withdrawal has already been completed or its funds have already been released.",
        );

        error.statusCode = 409;
        throw error;
      }

      // Find the investor's wallet.
      const wallet = await Wallet.findOne({
        _id: withdrawal.wallet,
        investor: withdrawal.investor,
      }).session(session);

      if (!wallet) {
        const error = new Error("Investor wallet not found.");
        error.statusCode = 404;
        throw error;
      }

      // Calculate monetary values using integer cents.
      const withdrawalAmountCents = parseCents(withdrawal.amount.toString());

      const balanceBeforeCents = parseCents(wallet.balance.toString());

      const reservedBeforeCents = wallet.reservedBalance
        ? parseCents(wallet.reservedBalance.toString())
        : 0n;

      // Validate the wallet before debiting.
      if (
        reservedBeforeCents > balanceBeforeCents ||
        reservedBeforeCents < withdrawalAmountCents ||
        balanceBeforeCents < withdrawalAmountCents
      ) {
        const error = new Error(
          "Wallet balance or reserved balance is insufficient or invalid. Investigate this wallet before completing the payout.",
        );

        error.statusCode = 409;
        throw error;
      }

      const balanceAfterCents = balanceBeforeCents - withdrawalAmountCents;

      const reservedAfterCents = reservedBeforeCents - withdrawalAmountCents;

      const availableBeforeCents = balanceBeforeCents - reservedBeforeCents;

      const availableAfterCents = balanceAfterCents - reservedAfterCents;

      const balanceBefore = formatCents(balanceBeforeCents);

      const balanceAfter = formatCents(balanceAfterCents);

      const reservedBefore = formatCents(reservedBeforeCents);

      const reservedAfter = formatCents(reservedAfterCents);

      const availableBefore = formatCents(availableBeforeCents);

      const availableAfter = formatCents(availableAfterCents);

      const withdrawalAmount = formatCents(withdrawalAmountCents);

      // Debit total balance and release the reservation.
      const updatedWallet = await Wallet.findOneAndUpdate(
        {
          _id: wallet._id,
          investor: withdrawal.investor,
          balance: wallet.balance,
          reservedBalance: wallet.reservedBalance,
        },
        {
          $set: {
            balance: mongoose.Types.Decimal128.fromString(balanceAfter),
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
          "Wallet changed while completing this payout. Please try again.",
        );

        error.statusCode = 409;
        throw error;
      }

      const completionDate = new Date();

      // Mark the withdrawal as successfully completed.
      const updatedWithdrawal = await Withdrawal.findOneAndUpdate(
        {
          _id: withdrawal._id,
          status: "processing",
          completedAt: null,
          releasedAt: null,
        },
        {
          $set: {
            status: "successful",
            completedBy: req.user._id,
            completedAt: completionDate,
            payoutReference: cleanPayoutReference,
            releasedAt: completionDate,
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
          "Withdrawal status changed or the payout was already completed.",
        );

        error.statusCode = 409;
        throw error;
      }

      // Create the actual wallet debit transaction.
      const [transaction] = await WalletTransaction.create(
        [
          {
            investor: withdrawal.investor,
            wallet: wallet._id,
            type: "withdrawal",
            amount: mongoose.Types.Decimal128.fromString(withdrawalAmount),
            currency: "USD",
            direction: "debit",
            status: "completed",
            reference: `NC-WDP-${withdrawal.reference}`,
            description:
              "Withdrawal payout completed after independent bank payment verification.",
            balanceBefore: mongoose.Types.Decimal128.fromString(balanceBefore),
            balanceAfter: mongoose.Types.Decimal128.fromString(balanceAfter),
            processedBy: req.user._id,
            metadata: {
              withdrawalId: withdrawal._id,
              withdrawalReference: withdrawal.reference,
              payoutReference: cleanPayoutReference,
              reservedBefore,
              reservedAfter,
              availableBefore,
              availableAfter,
              completedAt: completionDate,
            },
          },
        ],
        { session },
      );

      // Record administrator activity in the same transaction.
      await logAdminActivity({
        req,
        action: "complete_withdrawal",
        resourceType: "withdrawal",
        resourceId: withdrawal._id,
        description: `Administrator completed withdrawal ${withdrawal.reference} using verified payout reference ${cleanPayoutReference}.`,
        changes: [
          {
            field: "status",
            oldValue: "processing",
            newValue: "successful",
          },
          {
            field: "payoutReference",
            newValue: cleanPayoutReference,
          },
          {
            field: "balance",
            oldValue: balanceBefore,
            newValue: balanceAfter,
          },
          {
            field: "reservedBalance",
            oldValue: reservedBefore,
            newValue: reservedAfter,
          },
        ],
        session,
      });

      completionResult = {
        wallet: {
          balanceBefore,
          balanceAfter,
          reservedBalanceBefore: reservedBefore,
          reservedBalanceAfter: reservedAfter,
          availableBalanceBefore: availableBefore,
          availableBalanceAfter: availableAfter,
        },
        transaction: {
          id: transaction._id,
          reference: transaction.reference,
          type: transaction.type,
          direction: transaction.direction,
          status: transaction.status,
        },
      };
    });

    // Retrieve the completed withdrawal.
    const updatedWithdrawal = await Withdrawal.findById(id)
      .populate("investor", "firstName lastName email")
      .populate("wallet", "currency balance reservedBalance")
      .populate("reviewedBy", "firstName lastName email")
      .populate("approvedBy", "firstName lastName email")
      .populate("processedBy", "firstName lastName email")
      .populate("completedBy", "firstName lastName email");

    if (!updatedWithdrawal) {
      return res.status(404).json({
        status: "error",
        message: "Withdrawal request not found.",
      });
    }

    // Never expose the full bank account number.
    updatedWithdrawal.bankDetails.accountNumber = maskAccountNumber(
      updatedWithdrawal.bankDetails.accountNumber,
    );

    return res.status(200).json({
      status: "success",
      message: "Withdrawal payout completed successfully.",
      data: {
        withdrawal: updatedWithdrawal,
        wallet: completionResult.wallet,
        transaction: completionResult.transaction,
      },
    });
  } catch (error) {
    console.error("Complete Withdrawal Error:", error);

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        status: "error",
        message: error.message,
      });
    }

    if (error.code === 11000) {
      return res.status(409).json({
        status: "error",
        message:
          "This payout reference or transaction reference already exists. Investigate before retrying.",
      });
    }

    return res.status(500).json({
      status: "error",
      message:
        "Unable to complete withdrawal. No partial changes were committed.",
    });
  } finally {
    await session.endSession();
  }
};

/* =====================================================
   FAIL PROCESSING WITHDRAWAL
   RELEASE RESERVED FUNDS WITHOUT DEBITING WALLET
===================================================== */

exports.failWithdrawal = async (req, res) => {
  const { id } = req.params;
  const { failureReason } = req.body || {};

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({
      status: "error",
      message: "Invalid withdrawal ID.",
    });
  }

  if (typeof failureReason !== "string" || !failureReason.trim()) {
    return res.status(400).json({
      status: "error",
      message: "Please provide a reason for the failed payout.",
    });
  }

  const cleanFailureReason = failureReason.trim();

  if (cleanFailureReason.length > 500) {
    return res.status(400).json({
      status: "error",
      message: "Failure reason cannot exceed 500 characters.",
    });
  }

  const session = await mongoose.startSession();

  let failureResult;

  try {
    await session.withTransaction(async () => {
      // Find the withdrawal.
      const withdrawal = await Withdrawal.findById(id).session(session);

      if (!withdrawal) {
        const error = new Error("Withdrawal request not found.");
        error.statusCode = 404;
        throw error;
      }

      // Only processing withdrawals can be marked as failed.
      if (withdrawal.status !== "processing") {
        const error = new Error(
          `This withdrawal cannot be marked as failed because its current status is ${withdrawal.status}. Only processing withdrawals can be failed.`,
        );

        error.statusCode = 409;
        throw error;
      }

      // Prevent releasing funds more than once.
      if (withdrawal.completedAt || withdrawal.releasedAt) {
        const error = new Error(
          "This withdrawal has already been completed or its reserved funds have already been released.",
        );

        error.statusCode = 409;
        throw error;
      }

      // Find the investor's wallet.
      const wallet = await Wallet.findOne({
        _id: withdrawal.wallet,
        investor: withdrawal.investor,
      }).session(session);

      if (!wallet) {
        const error = new Error("Investor wallet not found.");
        error.statusCode = 404;
        throw error;
      }

      // Calculate money using integer cents.
      const withdrawalAmountCents = parseCents(withdrawal.amount.toString());

      const balanceBeforeCents = parseCents(wallet.balance.toString());

      const reservedBeforeCents = wallet.reservedBalance
        ? parseCents(wallet.reservedBalance.toString())
        : 0n;

      // Validate the reservation.
      if (
        reservedBeforeCents > balanceBeforeCents ||
        reservedBeforeCents < withdrawalAmountCents
      ) {
        const error = new Error(
          "Reserved wallet balance is insufficient or invalid. Investigate this wallet before failing the withdrawal.",
        );

        error.statusCode = 409;
        throw error;
      }

      // Release the reservation.
      // The investor's total wallet balance remains unchanged.
      const reservedAfterCents = reservedBeforeCents - withdrawalAmountCents;

      const availableBeforeCents = balanceBeforeCents - reservedBeforeCents;

      const availableAfterCents = balanceBeforeCents - reservedAfterCents;

      const balance = formatCents(balanceBeforeCents);
      const reservedBefore = formatCents(reservedBeforeCents);
      const reservedAfter = formatCents(reservedAfterCents);
      const availableBefore = formatCents(availableBeforeCents);
      const availableAfter = formatCents(availableAfterCents);
      const withdrawalAmount = formatCents(withdrawalAmountCents);

      // Update reservedBalance only.
      const updatedWallet = await Wallet.findOneAndUpdate(
        {
          _id: wallet._id,
          investor: withdrawal.investor,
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
          "Wallet changed while processing this failure. Please try again.",
        );

        error.statusCode = 409;
        throw error;
      }

      const failureDate = new Date();

      // Update withdrawal status and release marker.
      const updatedWithdrawal = await Withdrawal.findOneAndUpdate(
        {
          _id: withdrawal._id,
          status: "processing",
          completedAt: null,
          releasedAt: null,
        },
        {
          $set: {
            status: "failed",
            failureReason: cleanFailureReason,
            releasedAt: failureDate,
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
          "Withdrawal status changed or its reserved funds have already been released.",
        );

        error.statusCode = 409;
        throw error;
      }

      // Record the reservation release in the wallet ledger.
      const [transaction] = await WalletTransaction.create(
        [
          {
            investor: withdrawal.investor,
            wallet: wallet._id,
            type: "withdrawal_release",
            amount: mongoose.Types.Decimal128.fromString(withdrawalAmount),
            currency: "USD",
            direction: "credit",
            status: "completed",
            reference: `NC-WDRL-${withdrawal.reference}`,
            description:
              "Reserved funds released after withdrawal payout failed.",
            balanceBefore: mongoose.Types.Decimal128.fromString(balance),
            balanceAfter: mongoose.Types.Decimal128.fromString(balance),
            metadata: {
              withdrawalId: withdrawal._id,
              withdrawalReference: withdrawal.reference,
              reservedBefore,
              reservedAfter,
              availableBefore,
              availableAfter,
              failureReason: cleanFailureReason,
              failedAt: failureDate,
            },
          },
        ],
        { session },
      );

      // Record administrator activity atomically.
      await logAdminActivity({
        req,
        action: "fail_withdrawal",
        resourceType: "withdrawal",
        resourceId: withdrawal._id,
        description: `Administrator marked withdrawal ${withdrawal.reference} as failed and released its reserved funds.`,
        changes: [
          {
            field: "status",
            oldValue: "processing",
            newValue: "failed",
          },
          {
            field: "failureReason",
            newValue: cleanFailureReason,
          },
          {
            field: "balance",
            oldValue: balance,
            newValue: balance,
          },
          {
            field: "reservedBalance",
            oldValue: reservedBefore,
            newValue: reservedAfter,
          },
        ],
        session,
      });

      failureResult = {
        wallet: {
          balance,
          reservedBalanceBefore: reservedBefore,
          reservedBalanceAfter: reservedAfter,
          availableBalanceBefore: availableBefore,
          availableBalanceAfter: availableAfter,
        },
        transaction: {
          id: transaction._id,
          reference: transaction.reference,
          type: transaction.type,
          direction: transaction.direction,
          status: transaction.status,
        },
      };
    });

    // Retrieve the updated withdrawal.
    const updatedWithdrawal = await Withdrawal.findById(id)
      .populate("investor", "firstName lastName email")
      .populate("wallet", "currency balance reservedBalance")
      .populate("reviewedBy", "firstName lastName email")
      .populate("approvedBy", "firstName lastName email")
      .populate("processedBy", "firstName lastName email")
      .populate("completedBy", "firstName lastName email");

    if (!updatedWithdrawal) {
      return res.status(404).json({
        status: "error",
        message: "Withdrawal request not found.",
      });
    }

    // Never expose the full bank account number.
    updatedWithdrawal.bankDetails.accountNumber = maskAccountNumber(
      updatedWithdrawal.bankDetails.accountNumber,
    );

    return res.status(200).json({
      status: "success",
      message:
        "Withdrawal marked as failed. Reserved funds have been released without debiting the wallet balance.",
      data: {
        withdrawal: updatedWithdrawal,
        wallet: failureResult.wallet,
        transaction: failureResult.transaction,
      },
    });
  } catch (error) {
    console.error("Fail Withdrawal Error:", error);

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        status: "error",
        message: error.message,
      });
    }

    if (error.code === 11000) {
      return res.status(409).json({
        status: "error",
        message:
          "A duplicate transaction reference was detected. Investigate before retrying.",
      });
    }

    return res.status(500).json({
      status: "error",
      message:
        "Unable to mark withdrawal as failed. No partial changes were committed.",
    });
  } finally {
    await session.endSession();
  }
};
