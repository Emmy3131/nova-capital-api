
const mongoose = require("mongoose");
const crypto = require("crypto");

const User = require("../models/UserModel");
const Wallet = require("../models/WalletModel");
const WalletTransaction = require("../models/WalletTransactionModel");

const logAdminActivity = require("../utils/adminActivityLogger");

/* =====================================================
   MONEY HELPERS
   USE INTEGER CENTS TO AVOID FLOATING-POINT ERRORS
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
   GENERATE UNIQUE ADJUSTMENT REFERENCE
===================================================== */

const generateAdjustmentReference = () => {
  return `NC-ADJ-${Date.now()}-${crypto
    .randomBytes(5)
    .toString("hex")
    .toUpperCase()}`;
};

/* =====================================================
   ADMIN WALLET ADJUSTMENT
   RESPECT RESERVED WITHDRAWAL FUNDS
   ATOMIC MONGODB TRANSACTION
===================================================== */

exports.adjustInvestorWallet = async (req, res) => {
  const { investorId } = req.params;
  const { amount, direction, reason } = req.body;

  if (!mongoose.Types.ObjectId.isValid(investorId)) {
    return res.status(400).json({
      status: "fail",
      message: "Invalid investor ID.",
    });
  }

  if (typeof amount !== "string") {
    return res.status(400).json({
      status: "fail",
      message: "Amount must be provided as a decimal string.",
    });
  }

  if (!["credit", "debit"].includes(direction)) {
    return res.status(400).json({
      status: "fail",
      message: "Direction must be credit or debit.",
    });
  }

  if (
    typeof reason !== "string" ||
    reason.trim().length < 5 ||
    reason.trim().length > 500
  ) {
    return res.status(400).json({
      status: "fail",
      message: "Provide a reason between 5 and 500 characters.",
    });
  }

  let amountCents;

  try {
    amountCents = parseCents(amount);

    if (amountCents <= 0n) {
      return res.status(400).json({
        status: "fail",
        message: "Adjustment amount must be greater than zero.",
      });
    }
  } catch (error) {
    return res.status(400).json({
      status: "fail",
      message: "Enter a valid amount with no more than 2 decimal places.",
    });
  }

  const session = await mongoose.startSession();

  let adjustmentResult;

  try {
    await session.withTransaction(async () => {
      const investor = await User.findOne({
        _id: investorId,
        role: "investor",
      })
        .select("_id firstName lastName email")
        .session(session);

      if (!investor) {
        const error = new Error("Investor not found.");
        error.statusCode = 404;
        throw error;
      }

      const wallet = await Wallet.findOne({
        investor: investor._id,
      }).session(session);

      if (!wallet) {
        const error = new Error("Investor wallet not found.");
        error.statusCode = 404;
        throw error;
      }

      if (wallet.status !== "active") {
        const error = new Error(
          "This wallet is frozen. Unfreeze it before making adjustments.",
        );
        error.statusCode = 409;
        throw error;
      }

      if (wallet.currency !== "USD") {
        const error = new Error("Only USD wallet adjustments are supported.");
        error.statusCode = 400;
        throw error;
      }

      const balanceBeforeCents = parseCents(wallet.balance.toString());

      // Support existing wallets created before reservedBalance was added.
      const reservedBalanceCents = wallet.reservedBalance
        ? parseCents(wallet.reservedBalance.toString())
        : 0n;

      if (reservedBalanceCents > balanceBeforeCents) {
        const error = new Error(
          "Wallet reserved balance exceeds its total balance. Manual review is required.",
        );
        error.statusCode = 409;
        throw error;
      }

      const availableBalanceBeforeCents =
        balanceBeforeCents - reservedBalanceCents;

      let balanceAfterCents;

      if (direction === "credit") {
        balanceAfterCents = balanceBeforeCents + amountCents;
      } else {
        // Never allow an admin debit to consume reserved withdrawal funds.
        if (amountCents > availableBalanceBeforeCents) {
          const error = new Error(
            "Insufficient available wallet balance. Some funds may be reserved for pending withdrawals.",
          );
          error.statusCode = 400;
          throw error;
        }

        balanceAfterCents = balanceBeforeCents - amountCents;
      }

      const availableBalanceAfterCents =
        balanceAfterCents - reservedBalanceCents;

      const balanceBefore = formatCents(balanceBeforeCents);
      const balanceAfter = formatCents(balanceAfterCents);
      const reservedBalance = formatCents(reservedBalanceCents);
      const availableBalanceBefore = formatCents(
        availableBalanceBeforeCents,
      );
      const availableBalanceAfter = formatCents(
        availableBalanceAfterCents,
      );
      const adjustmentAmount = formatCents(amountCents);

      /*
       * Protect against concurrent wallet changes.
       * The reserved balance must still match the value we read.
       * Older wallets without this field are matched separately.
       */
      const reservedBalanceCondition = wallet.reservedBalance
        ? wallet.reservedBalance
        : { $exists: false };

      const updatedWallet = await Wallet.findOneAndUpdate(
        {
          _id: wallet._id,
          investor: investor._id,
          status: "active",
          balance: wallet.balance,
          reservedBalance: reservedBalanceCondition,
        },
        {
          $set: {
            balance: mongoose.Types.Decimal128.fromString(balanceAfter),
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
          "Wallet balance or reserved funds changed during adjustment. Please try again.",
        );
        error.statusCode = 409;
        throw error;
      }

      const reference = generateAdjustmentReference();

      // Record the wallet transaction.
      const [transaction] = await WalletTransaction.create(
        [
          {
            investor: investor._id,
            wallet: wallet._id,
            type: "adjustment",
            amount: mongoose.Types.Decimal128.fromString(adjustmentAmount),
            currency: "USD",
            direction,
            status: "completed",
            reference,
            description: reason.trim(),
            balanceBefore: mongoose.Types.Decimal128.fromString(balanceBefore),
            balanceAfter: mongoose.Types.Decimal128.fromString(balanceAfter),
            processedBy: req.user._id,
            metadata: {
              adjustmentReason: reason.trim(),
              adjustmentDirection: direction,
              reservedBalance,
              availableBalanceBefore,
              availableBalanceAfter,
            },
          },
        ],
        { session },
      );

      // Record the administrator activity in the same transaction.
      await logAdminActivity({
        req,
        action: "adjust_wallet",
        targetId: investor._id,
        resourceType: "wallet",
        resourceId: wallet._id,
        description: `Administrator made a ${direction} wallet adjustment: ${reason.trim()}`,
        changes: [
          {
            field: "balance",
            oldValue: balanceBefore,
            newValue: balanceAfter,
          },
          {
            field: "adjustmentAmount",
            oldValue: "0.00",
            newValue: adjustmentAmount,
          },
          {
            field: "direction",
            oldValue: null,
            newValue: direction,
          },
          {
            field: "reservedBalance",
            oldValue: reservedBalance,
            newValue: reservedBalance,
          },
          {
            field: "availableBalance",
            oldValue: availableBalanceBefore,
            newValue: availableBalanceAfter,
          },
        ],
        session,
      });

      adjustmentResult = {
        investor: {
          id: investor._id,
          name: `${investor.firstName} ${investor.lastName}`,
          email: investor.email,
        },
        wallet: {
          id: updatedWallet._id,
          currency: updatedWallet.currency,
          balanceBefore,
          balanceAfter,
          reservedBalance,
          availableBalanceBefore,
          availableBalanceAfter,
          status: updatedWallet.status,
        },
        transaction: {
          id: transaction._id,
          reference: transaction.reference,
          type: transaction.type,
          direction: transaction.direction,
          amount: adjustmentAmount,
          status: transaction.status,
          description: transaction.description,
        },
      };
    });

    return res.status(200).json({
      status: "success",
      message: "Investor wallet adjusted successfully.",
      data: adjustmentResult,
    });
  } catch (error) {
    console.error("Admin wallet adjustment error:", error);

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        status: "fail",
        message: error.message,
      });
    }

    return res.status(500).json({
      status: "error",
      message:
        "Unable to adjust investor wallet. No partial adjustment was committed.",
    });
  } finally {
    await session.endSession();
  }
};
