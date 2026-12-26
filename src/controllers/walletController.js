
const mongoose = require("mongoose");

const Wallet = require("../models/WalletModel");
const WalletTransaction = require("../models/WalletTransactionModel");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =====================================================
   MONEY HELPERS
   USE INTEGER CENTS TO AVOID FLOATING-POINT ERRORS
===================================================== */

const parseCents = (value) => {
  const amount = String(value);

  if (!/^\d+(\.\d{1,2})?$/.test(amount)) {
    throw new AppError("Invalid wallet monetary amount.", 500);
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

exports.getMyWallet = catchAsync(async (req, res) => {
  if (req.user.role !== "investor") {
    throw new AppError(
      "Only investors can access investor wallets.",
      403,
    );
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
        // Another request may have created the wallet simultaneously.
        wallet = await Wallet.findOne({
          investor: req.user._id,
        });
      } else {
        throw error;
      }
    }
  }

  if (!wallet) {
    throw new AppError(
      "Wallet could not be retrieved or created.",
      500,
    );
  }

  const balanceCents = parseCents(wallet.balance.toString());

  const reservedBalanceCents = wallet.reservedBalance
    ? parseCents(wallet.reservedBalance.toString())
    : 0n;

  if (reservedBalanceCents > balanceCents) {
    throw new AppError(
      "Wallet reserved balance is invalid. Please contact support.",
      409,
    );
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
});

/* =====================================================
   GET MY WALLET TRANSACTIONS
   SEARCH, FILTER AND PAGINATION
===================================================== */

exports.getMyTransactions = catchAsync(async (req, res) => {
  if (req.user.role !== "investor") {
    throw new AppError(
      "Only investors can access wallet transactions.",
      403,
    );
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
    throw new AppError("Invalid transaction type.", 400);
  }

  if (status && !allowedStatuses.includes(status)) {
    throw new AppError("Invalid transaction status.", 400);
  }

  if (direction && !allowedDirections.includes(direction)) {
    throw new AppError("Invalid transaction direction.", 400);
  }

  let parsedStartDate;
  let parsedEndDate;

  if (startDate) {
    parsedStartDate = new Date(startDate);

    if (Number.isNaN(parsedStartDate.getTime())) {
      throw new AppError("Invalid start date.", 400);
    }
  }

  if (endDate) {
    parsedEndDate = new Date(endDate);

    if (Number.isNaN(parsedEndDate.getTime())) {
      throw new AppError("Invalid end date.", 400);
    }
  }

  if (
    parsedStartDate &&
    parsedEndDate &&
    parsedStartDate > parsedEndDate
  ) {
    throw new AppError(
      "Start date cannot be after end date.",
      400,
    );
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
});
