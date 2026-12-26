const mongoose = require("mongoose");
const crypto = require("crypto");

const User = require("../models/UserModel");
const Wallet = require("../models/WalletModel");
const WalletTransaction = require("../models/WalletTransactionModel");

const logAdminActivity = require("../utils/adminActivityLogger");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =====================================================
   MONEY HELPERS
   USE INTEGER CENTS TO AVOID FLOATING-POINT ERRORS
===================================================== */

const parseCents = (value) => {
  const amount = String(value);

  if (!/^\d+(\.\d{1,2})?$/.test(amount)) {
    throw new AppError(
      "Enter a valid amount with no more than 2 decimal places.",
      400,
    );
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

exports.adjustInvestorWallet = catchAsync(async (req, res) => {
  const { investorId } = req.params;
  const { amount, direction, reason } = req.body;

  /* =====================================================
     VALIDATION
  ===================================================== */

  if (!mongoose.Types.ObjectId.isValid(investorId)) {
    throw new AppError("Invalid investor ID.", 400);
  }

  if (typeof amount !== "string") {
    throw new AppError(
      "Amount must be provided as a decimal string.",
      400,
    );
  }

  if (!["credit", "debit"].includes(direction)) {
    throw new AppError("Direction must be credit or debit.", 400);
  }

  if (
    typeof reason !== "string" ||
    reason.trim().length < 5 ||
    reason.trim().length > 500
  ) {
    throw new AppError(
      "Provide a reason between 5 and 500 characters.",
      400,
    );
  }

  const amountCents = parseCents(amount);

  if (amountCents <= 0n) {
    throw new AppError(
      "Adjustment amount must be greater than zero.",
      400,
    );
  }

  /* =====================================================
     START DATABASE TRANSACTION
  ===================================================== */

  const session = await mongoose.startSession();

  let adjustmentResult;

  try {
    await session.withTransaction(async () => {
      /* =====================================================
         FIND INVESTOR
      ===================================================== */

      const investor = await User.findOne({
        _id: investorId,
        role: "investor",
      })
        .select("_id firstName lastName email")
        .session(session);

      if (!investor) {
        throw new AppError("Investor not found.", 404);
      }

      /* =====================================================
         FIND INVESTOR WALLET
      ===================================================== */

      const wallet = await Wallet.findOne({
        investor: investor._id,
      }).session(session);

      if (!wallet) {
        throw new AppError("Investor wallet not found.", 404);
      }

      if (wallet.status !== "active") {
        throw new AppError(
          "This wallet is frozen. Unfreeze it before making adjustments.",
          409,
        );
      }

      if (wallet.currency !== "USD") {
        throw new AppError(
          "Only USD wallet adjustments are supported.",
          400,
        );
      }

      /* =====================================================
         CALCULATE BALANCES
         SUPPORT WALLETS WITHOUT reservedBalance
      ===================================================== */

      const balanceBeforeCents = parseCents(
        wallet.balance.toString(),
      );

      const reservedBalanceCents = wallet.reservedBalance
        ? parseCents(wallet.reservedBalance.toString())
        : 0n;

      if (reservedBalanceCents > balanceBeforeCents) {
        throw new AppError(
          "Wallet reserved balance exceeds its total balance. Manual review is required.",
          409,
        );
      }

      const availableBalanceBeforeCents =
        balanceBeforeCents - reservedBalanceCents;

      let balanceAfterCents;

      if (direction === "credit") {
        balanceAfterCents = balanceBeforeCents + amountCents;
      } else {
        // Never allow an admin debit to consume reserved withdrawal funds.
        if (amountCents > availableBalanceBeforeCents) {
          throw new AppError(
            "Insufficient available wallet balance. Some funds may be reserved for pending withdrawals.",
            400,
          );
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

      /* =====================================================
         ATOMIC WALLET UPDATE
         PROTECT AGAINST CONCURRENT WALLET CHANGES
      ===================================================== */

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
            balance: mongoose.Types.Decimal128.fromString(
              balanceAfter,
            ),
          },
        },
        {
          new: true,
          runValidators: true,
          session,
        },
      );

      if (!updatedWallet) {
        throw new AppError(
          "Wallet balance or reserved funds changed during adjustment. Please try again.",
          409,
        );
      }

      /* =====================================================
         GENERATE ADJUSTMENT REFERENCE
      ===================================================== */

      const reference = generateAdjustmentReference();

      /* =====================================================
         CREATE WALLET TRANSACTION
      ===================================================== */

      const [transaction] = await WalletTransaction.create(
        [
          {
            investor: investor._id,
            wallet: wallet._id,
            type: "adjustment",
            amount: mongoose.Types.Decimal128.fromString(
              adjustmentAmount,
            ),
            currency: "USD",
            direction,
            status: "completed",
            reference,
            description: reason.trim(),
            balanceBefore: mongoose.Types.Decimal128.fromString(
              balanceBefore,
            ),
            balanceAfter: mongoose.Types.Decimal128.fromString(
              balanceAfter,
            ),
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

      /* =====================================================
         RECORD ADMIN ACTIVITY
         SAME DATABASE TRANSACTION
      ===================================================== */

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

      /* =====================================================
         PREPARE RESPONSE
      ===================================================== */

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

    /* =====================================================
       SUCCESS RESPONSE
    ===================================================== */

    return res.status(200).json({
      status: "success",
      message: "Investor wallet adjusted successfully.",
      data: adjustmentResult,
    });
  } finally {
    // Always release the MongoDB session.
    await session.endSession();
  }
});
