const mongoose = require("mongoose");

const Withdrawal = require("../models/WithdrawalModel");
const User = require("../models/UserModel");
const AdminActivityLog = require("../models/AdminActivityLogsModels");
const Wallet = require("../models/WalletModel");

/* =====================================================
   MASK BANK ACCOUNT NUMBER
===================================================== */

const maskAccountNumber = (accountNumber) => {
  if (!accountNumber) return null;

  const account = String(accountNumber);

  return `••••${account.slice(-4)}`;
};

/* =====================================================
   FORMAT WITHDRAWAL FOR ADMIN RESPONSE
   MASK FULL BANK ACCOUNT NUMBER
===================================================== */

const formatAdminWithdrawal = (withdrawal) => {
  const data =
    typeof withdrawal.toObject === "function"
      ? withdrawal.toObject()
      : { ...withdrawal };

  if (data.bankDetails) {
    data.bankDetails = {
      ...data.bankDetails,
      accountNumber: maskAccountNumber(
        data.bankDetails.accountNumber,
      ),
    };
  }

  return data;
};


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

  return `${whole}.${fraction.padEnd(2, "0")}`;
};

/* =====================================================
   GET ALL WITHDRAWAL REQUESTS
   SEARCH, FILTER AND PAGINATION
===================================================== */

exports.getAllWithdrawals = async (req, res) => {
  try {
    const {
      status,
      search = "",
      page = 1,
      limit = 10,
    } = req.query;

    const currentPage = Math.max(
      parseInt(page, 10) || 1,
      1,
    );

    const perPage = Math.min(
      Math.max(parseInt(limit, 10) || 10, 1),
      100,
    );

    const filter = {};

    const allowedStatuses = [
      "pending",
      "under_review",
      "approved",
      "processing",
      "successful",
      "rejected",
      "cancelled",
      "failed",
    ];

    if (status) {
      if (!allowedStatuses.includes(status)) {
        return res.status(400).json({
          status: "fail",
          message: "Invalid withdrawal status filter.",
        });
      }

      filter.status = status;
    }

    const searchTerm =
      typeof search === "string" ? search.trim() : "";

    if (searchTerm) {
      const escapedSearch = searchTerm.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&",
      );

      const searchRegex = new RegExp(escapedSearch, "i");

      // Search investor names and email addresses.
      const matchingInvestors = await User.find({
        role: "investor",
        $or: [
          { firstName: searchRegex },
          { lastName: searchRegex },
          { email: searchRegex },
        ],
      }).select("_id");

      const investorIds = matchingInvestors.map(
        (investor) => investor._id,
      );

      // Search by withdrawal reference or investor.
      filter.$or = [
        { reference: searchRegex },
        { investor: { $in: investorIds } },
      ];
    }

    const skip = (currentPage - 1) * perPage;

    const [withdrawals, totalWithdrawals] = await Promise.all([
      Withdrawal.find(filter)
        .populate(
          "investor",
          "firstName lastName email phone role",
        )
        .populate(
          "wallet",
          "currency balance reservedBalance status",
        )
        .populate(
          "reviewedBy",
          "firstName lastName email role",
        )
        .populate(
          "processedBy",
          "firstName lastName email role",
        )
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(perPage)
        .lean(),

      Withdrawal.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(
      totalWithdrawals / perPage,
    );

    return res.status(200).json({
      status: "success",
      results: withdrawals.length,
      pagination: {
        currentPage,
        perPage,
        totalWithdrawals,
        totalPages,
        hasNextPage: currentPage < totalPages,
        hasPreviousPage: currentPage > 1,
      },
      data: {
        withdrawals: withdrawals.map(formatAdminWithdrawal),
      },
    });
  } catch (error) {
    console.error("Get all withdrawals error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve withdrawal requests.",
    });
  }
};

/* =====================================================
   GET SINGLE WITHDRAWAL REQUEST
===================================================== */

exports.getWithdrawal = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        status: "fail",
        message: "Invalid withdrawal ID.",
      });
    }

    const withdrawal = await Withdrawal.findById(id)
      .populate(
        "investor",
        "firstName lastName email phone role",
      )
      .populate(
        "wallet",
        "currency balance reservedBalance status",
      )
      .populate(
        "reviewedBy",
        "firstName lastName email role",
      )
      .populate(
        "processedBy",
        "firstName lastName email role",
      )
      .lean();

    if (!withdrawal) {
      return res.status(404).json({
        status: "fail",
        message: "Withdrawal request not found.",
      });
    }

    return res.status(200).json({
      status: "success",
      data: {
        withdrawal: formatAdminWithdrawal(withdrawal),
      },
    });
  } catch (error) {
    console.error("Get withdrawal error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve withdrawal request.",
    });
  }
};



/* =====================================================
   GET WITHDRAWAL ACTIVITY HISTORY
   ADMIN AUDIT TRAIL
===================================================== */

exports.getWithdrawalHistory = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        status: "error",
        message: "Invalid withdrawal ID.",
      });
    }

    // Confirm that the withdrawal exists.
    const withdrawal = await Withdrawal.findById(id)
      .select("_id reference investor status createdAt")
      .populate("investor", "firstName lastName email")
      .lean();

    if (!withdrawal) {
      return res.status(404).json({
        status: "error",
        message: "Withdrawal request not found.",
      });
    }

    const currentPage = Math.max(
      parseInt(req.query.page, 10) || 1,
      1,
    );

    const perPage = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 20, 1),
      100,
    );

    const skip = (currentPage - 1) * perPage;

    // Retrieve only audit records belonging to this withdrawal.
    const filter = {
      resourceType: "withdrawal",
      resourceId: withdrawal._id,
    };

    const [activities, totalActivities] = await Promise.all([
      AdminActivityLog.find(filter)
        .populate("admin", "firstName lastName email role")
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(perPage)
        .lean(),

      AdminActivityLog.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(
      totalActivities / perPage,
    );

    return res.status(200).json({
      status: "success",
      results: activities.length,
      pagination: {
        currentPage,
        perPage,
        totalActivities,
        totalPages,
        hasNextPage: currentPage < totalPages,
        hasPreviousPage: currentPage > 1,
      },
      data: {
        withdrawal,
        history: activities,
      },
    });
  } catch (error) {
    console.error("Get withdrawal history error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve withdrawal activity history.",
    });
  }
};



/* =====================================================
   GET ADMIN WITHDRAWAL STATISTICS
   USD WITHDRAWAL OVERVIEW
===================================================== */

exports.getWithdrawalStatistics = async (req, res) => {
  try {
    const [
      withdrawalStatistics,
      walletStatistics,
    ] = await Promise.all([
      // Aggregate withdrawal counts and amounts.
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

                  totalSuccessfulAmount: {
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

      // Sum actual reserved wallet balances.
      Wallet.aggregate([
        {
          $match: {
            currency: "USD",
          },
        },
        {
          $group: {
            _id: null,
            totalReservedAmount: {
              $sum: "$reservedBalance",
            },
          },
        },
      ]),
    ]);

    const statuses = [
      "pending",
      "under_review",
      "approved",
      "processing",
      "successful",
      "rejected",
      "cancelled",
      "failed",
    ];

    const statusBreakdown =
      withdrawalStatistics[0]?.statusBreakdown || [];

    const overall =
      withdrawalStatistics[0]?.overall?.[0] || {};

    // Initialize every status so missing statuses return zero.
    const statusStatistics = {};

    for (const status of statuses) {
      statusStatistics[status] = {
        count: 0,
        amount: "0.00",
      };
    }

    // Fill in actual aggregation results.
    for (const item of statusBreakdown) {
      statusStatistics[item._id] = {
        count: item.count,
        amount: formatDecimalMoney(item.amount),
      };
    }

    const totalReservedAmount =
      walletStatistics[0]?.totalReservedAmount || null;

    return res.status(200).json({
      status: "success",
      message: "Withdrawal statistics retrieved successfully.",

      data: {
        currency: "USD",

        totalRequests: overall.totalRequests || 0,

        totalRequestedAmount: formatDecimalMoney(
          overall.totalRequestedAmount,
        ),

        totalSuccessfullyPaid: formatDecimalMoney(
          overall.totalSuccessfulAmount,
        ),

        totalCurrentlyReserved: formatDecimalMoney(
          totalReservedAmount,
        ),

        statusStatistics,
      },
    });
  } catch (error) {
    console.error("Get Withdrawal Statistics Error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve withdrawal statistics.",
    });
  }
};
