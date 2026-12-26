
const mongoose = require("mongoose");

const User = require("../models/UserModel");
const Wallet = require("../models/WalletModel");
const WalletTransaction = require("../models/WalletTransactionModel");

const logAdminActivity = require("../utils/adminActivityLogger");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =====================================================
   COMMON HELPERS
===================================================== */

const escapeRegex = (value) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getPagination = (query) => {
  const page = Math.max(parseInt(query.page, 10) || 1, 1);

  const limit = Math.min(
    Math.max(parseInt(query.limit, 10) || 10, 1),
    100,
  );

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
};

const moneyString = (value) =>
  value !== undefined && value !== null
    ? value.toString()
    : "0.00";

/* =====================================================
   GET ALL INVESTOR WALLETS
   ADMIN ONLY

   SUMMARY IS CALCULATED ACROSS ALL WALLETS,
   NOT JUST THE CURRENT PAGE.
===================================================== */

exports.getAllInvestorWallets = catchAsync(async (req, res) => {
  const { search, status } = req.query;

  const { page, limit, skip } = getPagination(req.query);

  const allowedStatuses = ["active", "frozen"];

  if (status && !allowedStatuses.includes(status)) {
    throw new AppError("Invalid wallet status.", 400);
  }

  const walletFilter = {};

  if (status) {
    walletFilter.status = status;
  }

  // Search investor records first.
  if (search && search.trim()) {
    const searchValue = search.trim().slice(0, 100);

    const searchRegex = new RegExp(
      escapeRegex(searchValue),
      "i",
    );

    const matchingInvestors = await User.find({
      role: "investor",
      $or: [
        { firstName: searchRegex },
        { lastName: searchRegex },
        { email: searchRegex },
        { phone: searchRegex },
      ],
    })
      .select("_id")
      .lean();

    const investorIds = matchingInvestors.map(
      (investor) => investor._id,
    );

    walletFilter.investor = {
      $in: investorIds,
    };
  } else {
    // Only return wallets belonging to investors.
    const investors = await User.find({
      role: "investor",
    })
      .select("_id")
      .lean();

    walletFilter.investor = {
      $in: investors.map((investor) => investor._id),
    };
  }

  const [
    wallets,
    totalWallets,
    summaryResult,
  ] = await Promise.all([
    Wallet.find(walletFilter)
      .populate({
        path: "investor",
        select: "firstName lastName email phone status",
      })
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),

    Wallet.countDocuments(walletFilter),

    // Overall summary: deliberately independent of filters
    // and pagination.
    Wallet.aggregate([
      {
        $group: {
          _id: null,

          totalWallets: {
            $sum: 1,
          },

          totalBalance: {
            $sum: "$balance",
          },

          totalReservedBalance: {
            $sum: {
              $ifNull: ["$reservedBalance", 0],
            },
          },

          totalAvailableBalance: {
            $sum: {
              $subtract: [
                "$balance",
                {
                  $ifNull: ["$reservedBalance", 0],
                },
              ],
            },
          },

          activeWallets: {
            $sum: {
              $cond: [
                { $eq: ["$status", "active"] },
                1,
                0,
              ],
            },
          },

          frozenWallets: {
            $sum: {
              $cond: [
                { $eq: ["$status", "frozen"] },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
  ]);

  const summary = summaryResult[0] || {
    totalWallets: 0,
    totalBalance: "0.00",
    totalReservedBalance: "0.00",
    totalAvailableBalance: "0.00",
    activeWallets: 0,
    frozenWallets: 0,
  };

  const formattedWallets = wallets
    .filter((wallet) => wallet.investor)
    .map((wallet) => {
      const balance = moneyString(wallet.balance);

      const reservedBalance = moneyString(
        wallet.reservedBalance,
      );

      const balanceCents = Math.round(
        Number(balance) * 100,
      );

      const reservedCents = Math.round(
        Number(reservedBalance) * 100,
      );

      return {
        id: wallet._id,
        investor: {
          id: wallet.investor._id,
          firstName: wallet.investor.firstName,
          lastName: wallet.investor.lastName,
          name: `${wallet.investor.firstName} ${wallet.investor.lastName}`,
          email: wallet.investor.email,
          phone: wallet.investor.phone,
          status: wallet.investor.status,
        },
        currency: wallet.currency,
        balance,
        reservedBalance,
        availableBalance: (
          (balanceCents - reservedCents) / 100
        ).toFixed(2),
        status: wallet.status,
        createdAt: wallet.createdAt,
        updatedAt: wallet.updatedAt,
      };
    });

  const totalPages = Math.ceil(totalWallets / limit);

  return res.status(200).json({
    status: "success",
    results: formattedWallets.length,

    pagination: {
      currentPage: page,
      perPage: limit,
      totalWallets,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1,
    },

    summary: {
      totalWallets: summary.totalWallets,
      totalBalance: moneyString(summary.totalBalance),
      totalReservedBalance: moneyString(
        summary.totalReservedBalance,
      ),
      totalAvailableBalance: moneyString(
        summary.totalAvailableBalance,
      ),
      activeWallets: summary.activeWallets,
      frozenWallets: summary.frozenWallets,
    },

    filters: {
      search: search || null,
      status: status || null,
    },

    data: {
      wallets: formattedWallets,
    },
  });
});

/* =====================================================
   GET AN INVESTOR'S WALLET
   ADMIN ONLY
===================================================== */

exports.getInvestorWallet = catchAsync(async (req, res) => {
  const { investorId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(investorId)) {
    throw new AppError("Invalid investor ID.", 400);
  }

  const investor = await User.findOne({
    _id: investorId,
    role: "investor",
  }).select("firstName lastName email phone status");

  if (!investor) {
    throw new AppError("Investor not found.", 404);
  }

  const wallet = await Wallet.findOne({
    investor: investor._id,
  });

  if (!wallet) {
    throw new AppError(
      "This investor does not have a wallet.",
      404,
    );
  }

  const balance = moneyString(wallet.balance);

  const reservedBalance = moneyString(
    wallet.reservedBalance,
  );

  const availableCents =
    Math.round(Number(balance) * 100) -
    Math.round(Number(reservedBalance) * 100);

  return res.status(200).json({
    status: "success",
    data: {
      investor,
      wallet: {
        id: wallet._id,
        currency: wallet.currency,
        balance,
        reservedBalance,
        availableBalance: (
          availableCents / 100
        ).toFixed(2),
        status: wallet.status,
        createdAt: wallet.createdAt,
        updatedAt: wallet.updatedAt,
      },
    },
  });
});

/* =====================================================
   GET AN INVESTOR'S WALLET TRANSACTIONS
   ADMIN ONLY
===================================================== */

exports.getInvestorWalletTransactions = catchAsync(
  async (req, res) => {
    const { investorId } = req.params;

    const { type, status, direction } = req.query;

    if (!mongoose.Types.ObjectId.isValid(investorId)) {
      throw new AppError("Invalid investor ID.", 400);
    }

    const investor = await User.findOne({
      _id: investorId,
      role: "investor",
    }).select("_id firstName lastName email");

    if (!investor) {
      throw new AppError("Investor not found.", 404);
    }

    const allowedTypes = [
      "deposit",
      "withdrawal",
      "withdrawal_reservation",
      "withdrawal_release",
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
      throw new AppError(
        "Invalid transaction direction.",
        400,
      );
    }

    const { page, limit, skip } = getPagination(req.query);

    const wallet = await Wallet.findOne({
      investor: investor._id,
    }).select("_id currency balance reservedBalance status");

    if (!wallet) {
      throw new AppError(
        "Investor wallet not found.",
        404,
      );
    }

    const filter = {
      investor: investor._id,
      wallet: wallet._id,
    };

    if (type) filter.type = type;
    if (status) filter.status = status;
    if (direction) filter.direction = direction;

    const [
      transactions,
      totalTransactions,
    ] = await Promise.all([
      WalletTransaction.find(filter)
        .select("-metadata -__v")
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),

      WalletTransaction.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(
      totalTransactions / limit,
    );

    const balance = moneyString(wallet.balance);

    const reservedBalance = moneyString(
      wallet.reservedBalance,
    );

    const availableCents =
      Math.round(Number(balance) * 100) -
      Math.round(Number(reservedBalance) * 100);

    return res.status(200).json({
      status: "success",
      results: transactions.length,
      investor,

      wallet: {
        currency: wallet.currency,
        balance,
        reservedBalance,
        availableBalance: (
          availableCents / 100
        ).toFixed(2),
        status: wallet.status,
      },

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
      },

      data: {
        transactions,
      },
    });
  },
);

/* =====================================================
   GET ALL INVESTOR WALLET TRANSACTIONS
   ADMIN ONLY
===================================================== */

exports.getAllWalletTransactions = catchAsync(
  async (req, res) => {
    const {
      type,
      status,
      direction,
      search,
      startDate,
      endDate,
    } = req.query;

    const allowedTypes = [
      "deposit",
      "withdrawal",
      "withdrawal_reservation",
      "withdrawal_release",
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
      throw new AppError(
        "Invalid transaction direction.",
        400,
      );
    }

    const { page, limit, skip } = getPagination(req.query);

    const filter = {};

    if (type) filter.type = type;
    if (status) filter.status = status;
    if (direction) filter.direction = direction;

    /* =====================================================
       DATE FILTERS
    ===================================================== */

    if (startDate || endDate) {
      const createdAt = {};

      if (startDate) {
        const start = new Date(startDate);

        if (Number.isNaN(start.getTime())) {
          throw new AppError("Invalid start date.", 400);
        }

        start.setHours(0, 0, 0, 0);

        createdAt.$gte = start;
      }

      if (endDate) {
        const end = new Date(endDate);

        if (Number.isNaN(end.getTime())) {
          throw new AppError("Invalid end date.", 400);
        }

        end.setHours(23, 59, 59, 999);

        createdAt.$lte = end;
      }

      filter.createdAt = createdAt;
    }

    /* =====================================================
       SEARCH FILTER
    ===================================================== */

    if (search && search.trim()) {
      const searchValue = search.trim().slice(0, 100);

      const searchRegex = new RegExp(
        escapeRegex(searchValue),
        "i",
      );

      const matchingInvestors = await User.find({
        role: "investor",
        $or: [
          { firstName: searchRegex },
          { lastName: searchRegex },
          { email: searchRegex },
        ],
      })
        .select("_id")
        .lean();

      const investorIds = matchingInvestors.map(
        (investor) => investor._id,
      );

      filter.$or = [
        { reference: searchRegex },
        { investor: { $in: investorIds } },
      ];
    }

    /* =====================================================
       FETCH TRANSACTIONS AND SUMMARY
    ===================================================== */

    const [
      transactions,
      totalTransactions,
      summaryResult,
    ] = await Promise.all([
      WalletTransaction.find(filter)
        .select("-metadata -__v")
        .populate({
          path: "investor",
          select: "firstName lastName email",
        })
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),

      WalletTransaction.countDocuments(filter),

      WalletTransaction.aggregate([
        {
          $group: {
            _id: null,

            totalTransactions: {
              $sum: 1,
            },

            deposits: {
              $sum: {
                $cond: [
                  { $eq: ["$type", "deposit"] },
                  1,
                  0,
                ],
              },
            },

            withdrawals: {
              $sum: {
                $cond: [
                  { $eq: ["$type", "withdrawal"] },
                  1,
                  0,
                ],
              },
            },

            investmentTransactions: {
              $sum: {
                $cond: [
                  { $eq: ["$type", "investment"] },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
    ]);

    const summary = summaryResult[0] || {
      totalTransactions: 0,
      deposits: 0,
      withdrawals: 0,
      investmentTransactions: 0,
    };

    const totalPages = Math.ceil(
      totalTransactions / limit,
    );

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

      summary: {
        totalTransactions: summary.totalTransactions,
        deposits: summary.deposits,
        withdrawals: summary.withdrawals,
        investmentTransactions:
          summary.investmentTransactions,
      },

      filters: {
        type: type || null,
        status: status || null,
        direction: direction || null,
        search: search || null,
        startDate: startDate || null,
        endDate: endDate || null,
      },

      data: {
        transactions,
      },
    });
  },
);

/* =====================================================
   SHARED WALLET STATUS UPDATE
   ADMIN ONLY
   WALLET UPDATE AND AUDIT LOG ARE ATOMIC
===================================================== */

const updateInvestorWalletStatus = async ({
  req,
  investorId,
  currentStatus,
  newStatus,
  action,
  description,
  alreadyMessage,
  successMessage,
}) => {
  if (!mongoose.Types.ObjectId.isValid(investorId)) {
    throw new AppError("Invalid investor ID.", 400);
  }

  const investor = await User.findOne({
    _id: investorId,
    role: "investor",
  }).select("_id firstName lastName email");

  if (!investor) {
    throw new AppError("Investor not found.", 404);
  }

  const session = await mongoose.startSession();

  let updatedWallet;

  try {
    await session.withTransaction(async () => {
      const wallet = await Wallet.findOneAndUpdate(
        {
          investor: investor._id,
          status: currentStatus,
        },
        {
          $set: {
            status: newStatus,
          },
        },
        {
          new: true,
          runValidators: true,
          session,
        },
      );

      if (!wallet) {
        const existingWallet = await Wallet.findOne({
          investor: investor._id,
        }).session(session);

        if (!existingWallet) {
          throw new AppError(
            "Investor wallet not found.",
            404,
          );
        }

        throw new AppError(alreadyMessage, 409);
      }

      await logAdminActivity({
        req,
        action,
        targetId: investor._id,
        resourceType: "wallet",
        resourceId: wallet._id,
        description,
        changes: [
          {
            field: "status",
            oldValue: currentStatus,
            newValue: newStatus,
          },
        ],
        session,
      });

      updatedWallet = wallet;
    });

    const balance = moneyString(updatedWallet.balance);

    const reservedBalance = moneyString(
      updatedWallet.reservedBalance,
    );

    const availableCents =
      Math.round(Number(balance) * 100) -
      Math.round(Number(reservedBalance) * 100);

    return {
      status: "success",
      message: successMessage,
      data: {
        investorId: investor._id,
        wallet: {
          id: updatedWallet._id,
          currency: updatedWallet.currency,
          balance,
          reservedBalance,
          availableBalance: (
            availableCents / 100
          ).toFixed(2),
          status: updatedWallet.status,
        },
      },
    };
  } finally {
    await session.endSession();
  }
};

/* =====================================================
   FREEZE INVESTOR WALLET
   ADMIN ONLY
===================================================== */

exports.freezeInvestorWallet = catchAsync(
  async (req, res) => {
    const result = await updateInvestorWalletStatus({
      req,
      investorId: req.params.investorId,
      currentStatus: "active",
      newStatus: "frozen",
      action: "freeze_wallet",
      description: "Administrator froze investor wallet.",
      alreadyMessage: "Investor wallet is already frozen.",
      successMessage: "Investor wallet frozen successfully.",
    });

    return res.status(200).json(result);
  },
);

/* =====================================================
   UNFREEZE INVESTOR WALLET
   ADMIN ONLY
===================================================== */

exports.unfreezeInvestorWallet = catchAsync(
  async (req, res) => {
    const result = await updateInvestorWalletStatus({
      req,
      investorId: req.params.investorId,
      currentStatus: "frozen",
      newStatus: "active",
      action: "unfreeze_wallet",
      description: "Administrator unfroze investor wallet.",
      alreadyMessage: "Investor wallet is already active.",
      successMessage: "Investor wallet unfrozen successfully.",
    });

    return res.status(200).json(result);
  },
);
