const mongoose = require("mongoose");
const Deposit = require("../models/DepositModel");

/* =====================================================
   GET ALL DEPOSIT REQUESTS
   SEARCH, FILTER AND PAGINATION
===================================================== */

exports.getAllDeposits = async (req, res) => {
  try {
    const { status, search = "", page = 1, limit = 10 } = req.query;

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);

    const perPage = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 100);

    const filter = {};

    const allowedStatuses = [
      "pending",
      "under_review",
      "processing",
      "successful",
      "rejected",
      "cancelled",
    ];

    if (status) {
      if (!allowedStatuses.includes(status)) {
        return res.status(400).json({
          status: "fail",
          message: "Invalid deposit status filter.",
        });
      }

      filter.status = status;
    }

    // Search by deposit reference or transaction hash.
    if (typeof search === "string" && search.trim()) {
      const escapedSearch = search
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

      filter.$or = [
        {
          reference: new RegExp(escapedSearch, "i"),
        },
        {
          transactionHash: new RegExp(escapedSearch, "i"),
        },
        {
          paymentReference: new RegExp(escapedSearch, "i"),
        },
      ];
    }

    const skip = (currentPage - 1) * perPage;

    const [deposits, totalDeposits] = await Promise.all([
      Deposit.find(filter)
        .populate("investor", "firstName lastName email phone role")
        .populate("wallet", "currency balance reservedBalance status")
        .populate("reviewedBy", "firstName lastName email role")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(perPage)
        .lean(),

      Deposit.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(totalDeposits / perPage);

    return res.status(200).json({
      status: "success",
      results: deposits.length,

      pagination: {
        currentPage,
        perPage,
        totalDeposits,
        totalPages,
        hasNextPage: currentPage < totalPages,
        hasPreviousPage: currentPage > 1,
      },

      data: {
        deposits,
      },
    });
  } catch (error) {
    console.error("Get all deposits error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve deposit requests.",
    });
  }
};

/* =====================================================
   GET SINGLE DEPOSIT REQUEST
===================================================== */

exports.getDeposit = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        status: "fail",
        message: "Invalid deposit ID.",
      });
    }

    const deposit = await Deposit.findById(id)
      .populate("investor", "firstName lastName email phone role")
      .populate("wallet", "currency balance reservedBalance status")
      .populate("reviewedBy", "firstName lastName email role")
      .lean();

    if (!deposit) {
      return res.status(404).json({
        status: "fail",
        message: "Deposit request not found.",
      });
    }

    return res.status(200).json({
      status: "success",
      data: {
        deposit,
      },
    });
  } catch (error) {
    console.error("Get deposit error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve deposit request.",
    });
  }
};
