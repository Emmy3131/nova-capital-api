
const User = require("../models/UserModel");
const Deposit = require("../models/DepositModel");
const Withdrawal = require("../models/WithdrawalModel");
const Wallet = require("../models/WalletModel");

/* =====================================================
   FORMAT DECIMAL128 MONEY
   AVOID JAVASCRIPT FLOATING-POINT CONVERSION
===================================================== */

const formatDecimalMoney = (value) => {
  if (value === null || value === undefined) {
    return "0.00";
  }

  const amount = value.toString();

  if (!amount.includes(".")) {
    return `${amount}.00`;
  }

  const [whole, fraction] = amount.split(".");

  return `${whole}.${fraction.padEnd(2, "0").slice(0, 2)}`;
};

/* =====================================================
   BUILD STATUS STATISTICS
===================================================== */

const buildStatusStatistics = (statuses, results) => {
  const statistics = {};

  for (const status of statuses) {
    statistics[status] = {
      count: 0,
      amount: "0.00",
    };
  }

  for (const item of results || []) {
    if (!Object.prototype.hasOwnProperty.call(statistics, item._id)) {
      continue;
    }

    statistics[item._id] = {
      count: item.count,
      amount: formatDecimalMoney(item.amount),
    };
  }

  return statistics;
};

/* =====================================================
   GET ADMIN PROFILE
===================================================== */

exports.getMyProfile = async (req, res) => {
  try {
    const admin = await User.findById(req.user._id);

    if (!admin) {
      return res.status(404).json({
        status: "fail",
        message: "Administrator account not found.",
      });
    }

    return res.status(200).json({
      status: "success",
      message: "Administrator profile retrieved successfully.",
      data: { admin },
    });
  } catch (error) {
    console.error("Get admin profile error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve administrator profile.",
    });
  }
};

/* =====================================================
   GET ADMIN DASHBOARD OVERVIEW
   INVESTORS, DEPOSITS, WITHDRAWALS AND WALLETS
===================================================== */

exports.getOverview = async (req, res) => {
  try {
    const [
      totalInvestors,
      activeInvestors,
      suspendedInvestors,
      pendingInvestors,
      totalAdmins,
      recentInvestors,
      depositStatistics,
      withdrawalStatistics,
      walletStatistics,
    ] = await Promise.all([
      // Investor counts.
      User.countDocuments({ role: "investor" }),

      User.countDocuments({
        role: "investor",
        status: "active",
      }),

      User.countDocuments({
        role: "investor",
        status: "suspended",
      }),

      User.countDocuments({
        role: "investor",
        status: "pending",
      }),

      User.countDocuments({ role: "admin" }),

      // Latest registered investors.
      User.find({ role: "investor" })
        .select("firstName lastName email phone status createdAt")
        .sort({ createdAt: -1 })
        .limit(5),

      // Deposit aggregation.
      Deposit.aggregate([
        {
          $facet: {
            statusBreakdown: [
              {
                $group: {
                  _id: "$status",
                  count: { $sum: 1 },
                  amount: { $sum: "$amount" },
                },
              },
            ],

            overall: [
              {
                $group: {
                  _id: null,

                  totalRequests: {
                    $sum: 1,
                  },

                  totalRequestedAmount: {
                    $sum: "$amount",
                  },

                  totalSuccessfullyReceived: {
                    $sum: {
                      $cond: [
                        { $eq: ["$status", "successful"] },
                        "$amount",
                        0,
                      ],
                    },
                  },
                },
              },
            ],
          },
        },
      ]),

      // Withdrawal aggregation.
      Withdrawal.aggregate([
        {
          $facet: {
            statusBreakdown: [
              {
                $group: {
                  _id: "$status",
                  count: { $sum: 1 },
                  amount: { $sum: "$amount" },
                },
              },
            ],

            overall: [
              {
                $group: {
                  _id: null,

                  totalRequests: {
                    $sum: 1,
                  },

                  totalRequestedAmount: {
                    $sum: "$amount",
                  },

                  totalSuccessfullyPaid: {
                    $sum: {
                      $cond: [
                        { $eq: ["$status", "successful"] },
                        "$amount",
                        0,
                      ],
                    },
                  },
                },
              },
            ],
          },
        },
      ]),

      // Wallet aggregation.
      Wallet.aggregate([
        {
          $match: {
            currency: "USD",
          },
        },
        {
          $group: {
            _id: null,

            totalWallets: {
              $sum: 1,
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

            totalWalletBalance: {
              $sum: "$balance",
            },

            totalReservedBalance: {
              $sum: "$reservedBalance",
            },

            totalAvailableBalance: {
              $sum: {
                $subtract: [
                  "$balance",
                  "$reservedBalance",
                ],
              },
            },
          },
        },
      ]),
    ]);

    /* =============================================
       DEPOSIT STATISTICS
    ============================================= */

    const depositStatuses = [
      "pending",
      "under_review",
      "processing",
      "successful",
      "rejected",
      "cancelled",
    ];

    const depositData = depositStatistics[0] || {};

    const depositOverall =
      depositData.overall?.[0] || {};

    const depositStatusStatistics = buildStatusStatistics(
      depositStatuses,
      depositData.statusBreakdown,
    );

    /* =============================================
       WITHDRAWAL STATISTICS
    ============================================= */

    const withdrawalStatuses = [
      "pending",
      "under_review",
      "approved",
      "processing",
      "successful",
      "rejected",
      "cancelled",
      "failed",
    ];

    const withdrawalData = withdrawalStatistics[0] || {};

    const withdrawalOverall =
      withdrawalData.overall?.[0] || {};

    const withdrawalStatusStatistics = buildStatusStatistics(
      withdrawalStatuses,
      withdrawalData.statusBreakdown,
    );

    /* =============================================
       WALLET STATISTICS
    ============================================= */

    const walletData = walletStatistics[0] || {};

    /* =============================================
       RESPONSE
    ============================================= */

    return res.status(200).json({
      status: "success",
      message: "Admin dashboard overview retrieved successfully.",

      data: {
        currency: "USD",

        overview: {
          totalInvestors,
          activeInvestors,
          suspendedInvestors,
          pendingInvestors,
          totalAdmins,
        },

        deposits: {
          totalRequests: depositOverall.totalRequests || 0,

          totalRequestedAmount: formatDecimalMoney(
            depositOverall.totalRequestedAmount,
          ),

          totalSuccessfullyReceived: formatDecimalMoney(
            depositOverall.totalSuccessfullyReceived,
          ),

          statusStatistics: depositStatusStatistics,
        },

        withdrawals: {
          totalRequests: withdrawalOverall.totalRequests || 0,

          totalRequestedAmount: formatDecimalMoney(
            withdrawalOverall.totalRequestedAmount,
          ),

          totalSuccessfullyPaid: formatDecimalMoney(
            withdrawalOverall.totalSuccessfullyPaid,
          ),

          statusStatistics: withdrawalStatusStatistics,
        },

        wallets: {
          totalWallets: walletData.totalWallets || 0,
          activeWallets: walletData.activeWallets || 0,
          frozenWallets: walletData.frozenWallets || 0,

          totalWalletBalance: formatDecimalMoney(
            walletData.totalWalletBalance,
          ),

          totalReservedBalance: formatDecimalMoney(
            walletData.totalReservedBalance,
          ),

          totalAvailableBalance: formatDecimalMoney(
            walletData.totalAvailableBalance,
          ),
        },

        recentInvestors,
      },
    });
  } catch (error) {
    console.error("Admin dashboard overview error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve dashboard overview.",
    });
  }
};
