const mongoose = require("mongoose");

const Wallet = require("../models/WalletModel");
const WalletTransaction = require("../models/WalletTransactionModel");

/* =====================================================
   GET MY WALLET
   Creates a wallet if the investor does not have one.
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
        });
      } catch (error) {
        // Handles simultaneous requests attempting wallet creation.
        if (error.code === 11000) {
          wallet = await Wallet.findOne({
            investor: req.user._id,
          });
        } else {
          throw error;
        }
      }
    }

    return res.status(200).json({
      status: "success",
      data: {
        wallet: {
          id: wallet._id,
          currency: wallet.currency,
          balance: wallet.balance.toString(),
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
===================================================== */

exports.getMyTransactions = async (req, res) => {
  try {
    if (req.user.role !== "investor") {
      return res.status(403).json({
        status: "fail",
        message: "Only investors can access wallet transactions.",
      });
    }

    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);

    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 10, 1),
      100,
    );

    const skip = (page - 1) * limit;

    const wallet = await Wallet.findOne({
      investor: req.user._id,
    });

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

    const [transactions, totalTransactions] = await Promise.all([
      WalletTransaction.find(filter)
        .select("-metadata")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),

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
