const mongoose = require("mongoose");

const Deposit = require("../models/DepositModel");
const Wallet = require("../models/WalletModel");
const WalletTransaction = require("../models/WalletTransactionModel");
const AdminActivityLog = require("../models/AdminActivityLogsModels");

/* =====================================================
   PROCESS AND CREDIT VERIFIED DEPOSIT

   Uses MongoDB transactions to ensure:
   1. Wallet is credited.
   2. Wallet transaction is created.
   3. Deposit is marked successful.
   4. Admin activity is recorded.

   All operations succeed or fail together.
===================================================== */

exports.processDeposit = async (req, res) => {
  let session;

  try {
    const { id } = req.params;

    const { paymentVerified, verifiedPaymentReference } = req.body || {};

    /* =========================================
       VALIDATE DEPOSIT ID
    ========================================= */

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        status: "fail",
        message: "Invalid deposit ID.",
      });
    }

    /* =========================================
       VERIFY ADMIN CONFIRMATION
    ========================================= */

    if (paymentVerified !== true) {
      return res.status(400).json({
        status: "fail",
        message:
          "You must confirm that the payment has actually been received.",
      });
    }

    if (
      typeof verifiedPaymentReference !== "string" ||
      !verifiedPaymentReference.trim()
    ) {
      return res.status(400).json({
        status: "fail",
        message: "Please provide the verified bank transfer reference.",
      });
    }

    const verifiedReference = verifiedPaymentReference.trim();

    if (verifiedReference.length > 150) {
      return res.status(400).json({
        status: "fail",
        message: "Verified payment reference cannot exceed 150 characters.",
      });
    }

    session = await mongoose.startSession();

    let processedDepositId = null;
    let walletBefore = null;
    let walletAfter = null;
    let transactionReference = null;

    /* =========================================
       START DATABASE TRANSACTION
    ========================================= */

    await session.withTransaction(async () => {
      /* =====================================
         FIND DEPOSIT
      ===================================== */

      const deposit = await Deposit.findOne({
        _id: id,
      }).session(session);

      if (!deposit) {
        throw new Error("DEPOSIT_NOT_FOUND");
      }

      if (deposit.status !== "under_review") {
        throw new Error("DEPOSIT_NOT_UNDER_REVIEW");
      }

      if (deposit.creditedAt) {
        throw new Error("DEPOSIT_ALREADY_CREDITED");
      }

      /* =====================================
         VERIFY PAYMENT REFERENCE
      ===================================== */

      if (
        !deposit.paymentReference ||
        deposit.paymentReference.trim().toLowerCase() !==
          verifiedReference.toLowerCase()
      ) {
        throw new Error("PAYMENT_REFERENCE_MISMATCH");
      }

      /* =====================================
         VALIDATE DEPOSIT AMOUNT
      ===================================== */

      const amountString = deposit.amount.toString();

      if (
        !/^\d+(\.\d{1,2})?$/.test(amountString) ||
        !/[1-9]/.test(amountString)
      ) {
        throw new Error("INVALID_DEPOSIT_AMOUNT");
      }

      if (deposit.currency !== "USD") {
        throw new Error("UNSUPPORTED_DEPOSIT_CURRENCY");
      }

      /* =====================================
         FIND INVESTOR WALLET
      ===================================== */

      const wallet = await Wallet.findOne({
        _id: deposit.wallet,
        investor: deposit.investor,
      }).session(session);

      if (!wallet) {
        throw new Error("WALLET_NOT_FOUND");
      }

      if (wallet.status !== "active") {
        throw new Error("WALLET_NOT_ACTIVE");
      }

      if (wallet.currency !== deposit.currency) {
        throw new Error("WALLET_CURRENCY_MISMATCH");
      }

      /* =====================================
         PREVENT DUPLICATE TRANSACTIONS
      ===================================== */

      transactionReference = deposit.reference;

      const existingTransaction = await WalletTransaction.findOne({
        reference: transactionReference,
      }).session(session);

      if (existingTransaction) {
        throw new Error("DUPLICATE_WALLET_TRANSACTION");
      }

      /* =====================================
         RECORD WALLET BALANCE BEFORE CREDIT
      ===================================== */

      walletBefore = wallet.balance;

      /* =====================================
         CREDIT WALLET ATOMICALLY
      ===================================== */

      const updatedWallet = await Wallet.findOneAndUpdate(
        {
          _id: wallet._id,
          investor: deposit.investor,
          status: "active",
          balance: wallet.balance,
        },
        {
          $inc: {
            balance: deposit.amount,
          },
        },
        {
          new: true,
          session,
          runValidators: true,
        },
      );

      if (!updatedWallet) {
        throw new Error("WALLET_UPDATE_FAILED");
      }

      walletAfter = updatedWallet.balance;

      /* =====================================
         CREATE WALLET TRANSACTION
      ===================================== */

      await WalletTransaction.create(
        [
          {
            investor: deposit.investor,
            wallet: wallet._id,
            type: "deposit",
            amount: deposit.amount,
            currency: deposit.currency,
            direction: "credit",
            status: "completed",
            reference: transactionReference,
            description: `Verified deposit ${deposit.reference}`,
            balanceBefore: walletBefore,
            balanceAfter: walletAfter,
            processedBy: req.user._id,
            metadata: {
              depositId: deposit._id,
              depositReference: deposit.reference,
              paymentMethod: deposit.paymentMethod,
              paymentReference: verifiedReference,
            },
          },
        ],
        {
          session,
        },
      );

      /* =====================================
         MARK DEPOSIT SUCCESSFUL
      ===================================== */

      const now = new Date();

      const updatedDeposit = await Deposit.findOneAndUpdate(
        {
          _id: deposit._id,
          status: "under_review",
          creditedAt: null,
        },
        {
          $set: {
            status: "successful",
            verifiedAt: now,
            creditedAt: now,
            reviewedBy: req.user._id,
          },
        },
        {
          new: true,
          session,
          runValidators: true,
        },
      );

      if (!updatedDeposit) {
        throw new Error("DEPOSIT_STATUS_UPDATE_FAILED");
      }

      /* =====================================
         RECORD ADMIN ACTIVITY
      ===================================== */

      await AdminActivityLog.create(
        [
          {
            admin: req.user._id,
            target: deposit.investor,
            action: "process_deposit",
            resourceType: "deposit",
            resourceId: deposit._id,
            description: `Administrator successfully processed deposit ${deposit.reference} and credited the investor wallet.`,
            changes: [
              {
                field: "status",
                oldValue: "under_review",
                newValue: "successful",
              },
              {
                field: "walletBalance",
                oldValue: walletBefore.toString(),
                newValue: walletAfter.toString(),
              },
              {
                field: "creditedAmount",
                newValue: amountString,
              },
            ],
            ipAddress: req.ip,
            userAgent: req.get("user-agent") || "",
          },
        ],
        {
          session,
        },
      );

      processedDepositId = deposit._id;
    });

    /* =========================================
       FETCH COMMITTED RECORDS
    ========================================= */

    const processedDeposit = await Deposit.findById(processedDepositId)
      .populate("investor", "firstName lastName email")
      .populate("wallet")
      .populate("reviewedBy", "firstName lastName email");

    const walletTransaction = await WalletTransaction.findOne({
      reference: transactionReference,
    }).select("-metadata");

    return res.status(200).json({
      status: "success",
      message: "Deposit successfully verified and investor wallet credited.",
      data: {
        deposit: processedDeposit,
        wallet: {
          balanceBefore: walletBefore.toString(),
          balanceAfter: walletAfter.toString(),
          currency: processedDeposit.currency,
        },
        transaction: walletTransaction,
      },
    });
  } catch (error) {
    console.error("Process Deposit Error:", error);

    const errors = {
      DEPOSIT_NOT_FOUND: [404, "Deposit request not found."],
      DEPOSIT_NOT_UNDER_REVIEW: [
        400,
        "Only deposits under review can be processed.",
      ],
      DEPOSIT_ALREADY_CREDITED: [
        409,
        "This deposit has already been credited.",
      ],
      PAYMENT_REFERENCE_MISMATCH: [
        400,
        "The verified bank reference does not match the investor's submitted payment reference.",
      ],
      INVALID_DEPOSIT_AMOUNT: [400, "The deposit amount is invalid."],
      UNSUPPORTED_DEPOSIT_CURRENCY: [
        400,
        "Only USD deposits can be processed.",
      ],
      WALLET_NOT_FOUND: [404, "Investor wallet not found."],
      WALLET_NOT_ACTIVE: [400, "The investor wallet is not active."],
      WALLET_CURRENCY_MISMATCH: [
        400,
        "Wallet and deposit currencies do not match.",
      ],
      DUPLICATE_WALLET_TRANSACTION: [
        409,
        "A wallet transaction already exists for this deposit.",
      ],
      WALLET_UPDATE_FAILED: [
        409,
        "Unable to update wallet balance. Please retry.",
      ],
      DEPOSIT_STATUS_UPDATE_FAILED: [
        409,
        "Unable to update deposit status. The transaction was cancelled.",
      ],
    };

    const knownError = errors[error.message];

    if (knownError) {
      return res.status(knownError[0]).json({
        status: "fail",
        message: knownError[1],
      });
    }

    if (error.code === 11000) {
      return res.status(409).json({
        status: "fail",
        message:
          "A duplicate wallet transaction was detected. No additional credit was made.",
      });
    }

    return res.status(500).json({
      status: "error",
      message:
        "Unable to process deposit. No partial wallet credit should remain.",
    });
  } finally {
    if (session) {
      await session.endSession();
    }
  }
};
