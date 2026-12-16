
const mongoose = require("mongoose");

const Wallet = require("../models/WalletModel");
const WalletTransaction = require("../models/WalletTransactionModel");

/* =====================================================
   MONEY HELPERS
   USE INTEGER CENTS TO AVOID FLOATING-POINT ERRORS
===================================================== */

const parseCents = (value) => {
  const amount = String(value);

  if (!/^\d+(\.\d{1,2})?$/.test(amount)) {
    throw new Error("Invalid wallet monetary amount.");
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
   GET MY WALLET
   CREATES A WALLET IF THE INVESTOR DOES NOT HAVE ONE
===================================================== */

exports.getMyWallet = async (req, res) => {
  try {
    if (req.user.role !== "investor") {
      return res.status(403).json({
        status: "fail",
        message: "Only investors can access investor wallets.",
      });
    }

    let wallet = await Wallet.findOne({
      investor: req.user._id,
    });

    if (!wallet) {
      try {
        wallet = await Wallet.create({
          investor: req.user._id,
          currency: "USD",
          balance: mongoose.Types.Decimal128.fromString("0.00"),
          reservedBalance: mongoose.Types.Decimal128.fromString("0.00"),
        });
      } catch (error) {
        if (error.code === 11000) {
          wallet = await Wallet.findOne({
            investor: req.user._id,
          });
        } else {
          throw error;
        }
      }
    }

    if (!wallet) {
      throw new Error("Wallet could not be retrieved or created.");
    }

    const balanceCents = parseCents(wallet.balance.toString());

    const reservedBalanceCents = wallet.reservedBalance
      ? parseCents(wallet.reservedBalance.toString())
      : 0n;

    if (reservedBalanceCents > balanceCents) {
      return res.status(409).json({
        status: "fail",
        message:
          "Wallet reserved balance is invalid. Please contact support.",
      });
    }

    const availableBalanceCents =
      balanceCents - reservedBalanceCents;

    return res.status(200).json({
      status: "success",
      data: {
        wallet: {
          id: wallet._id,
          currency: wallet.currency,
          balance: formatCents(balanceCents),
          reservedBalance: formatCents(reservedBalanceCents),
          availableBalance: formatCents(availableBalanceCents),
          status: wallet.status,
          createdAt: wallet.createdAt,
          updatedAt: wallet.updatedAt,
        },
      },
    });
  } catch (error) {
    console.error("Get investor wallet error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve wallet.",
    });
  }
};

/* =====================================================
   GET MY WALLET TRANSACTIONS
   SEARCH, FILTER AND PAGINATION
===================================================== */

exports.getMyTransactions = async (req, res) => {
  try {
    if (req.user.role !== "investor") {
      return res.status(403).json({
        status: "fail",
        message: "Only investors can access wallet transactions.",
      });
    }

    const {
      type,
      status,
      direction,
      startDate,
      endDate,
    } = req.query;

    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);

    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 10, 1),
      100,
    );

    const skip = (page - 1) * limit;

    const allowedTypes = [
      "deposit",
      "withdrawal",
      "investment",
      "investment_return",
      "refund",
      "adjustment",
    ];

    const allowedStatuses = [
      "pending",
      "completed",
      "failed",
      "reversed",
    ];

    const allowedDirections = ["credit", "debit"];

    if (type && !allowedTypes.includes(type)) {
      return res.status(400).json({
        status: "fail",
        message: "Invalid transaction type.",
      });
    }

    if (status && !allowedStatuses.includes(status)) {
      return res.status(400).json({
        status: "fail",
        message: "Invalid transaction status.",
      });
    }

    if (direction && !allowedDirections.includes(direction)) {
      return res.status(400).json({
        status: "fail",
        message: "Invalid transaction direction.",
      });
    }

    let parsedStartDate;
    let parsedEndDate;

    if (startDate) {
      parsedStartDate = new Date(startDate);

      if (Number.isNaN(parsedStartDate.getTime())) {
        return res.status(400).json({
          status: "fail",
          message: "Invalid start date.",
        });
      }
    }

    if (endDate) {
      parsedEndDate = new Date(endDate);

      if (Number.isNaN(parsedEndDate.getTime())) {
        return res.status(400).json({
          status: "fail",
          message: "Invalid end date.",
        });
      }
    }

    if (
      parsedStartDate &&
      parsedEndDate &&
      parsedStartDate > parsedEndDate
    ) {
      return res.status(400).json({
        status: "fail",
        message: "Start date cannot be after end date.",
      });
    }

    const wallet = await Wallet.findOne({
      investor: req.user._id,
    }).select("_id");

    if (!wallet) {
      return res.status(200).json({
        status: "success",
        results: 0,
        pagination: {
          currentPage: page,
          perPage: limit,
          totalTransactions: 0,
          totalPages: 0,
          hasNextPage: false,
          hasPreviousPage: false,
        },
        data: {
          transactions: [],
        },
      });
    }

    const filter = {
      investor: req.user._id,
      wallet: wallet._id,
    };

    if (type) filter.type = type;
    if (status) filter.status = status;
    if (direction) filter.direction = direction;

    if (parsedStartDate || parsedEndDate) {
      filter.createdAt = {};

      if (parsedStartDate) {
        filter.createdAt.$gte = parsedStartDate;
      }

      if (parsedEndDate) {
        filter.createdAt.$lte = parsedEndDate;
      }
    }

    const [transactions, totalTransactions] = await Promise.all([
      WalletTransaction.find(filter)
        .select("-metadata -__v")
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),

      WalletTransaction.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(totalTransactions / limit);

    return res.status(200).json({
      status: "success",
      results: transactions.length,
      pagination: {
        currentPage: page,
        perPage: limit,
        totalTransactions,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
      filters: {
        type: type || null,
        status: status || null,
        direction: direction || null,
        startDate: startDate || null,
        endDate: endDate || null,
      },
      data: {
        transactions,
      },
    });
  } catch (error) {
    console.error("Get wallet transactions error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve wallet transactions.",
    });
  }
};
