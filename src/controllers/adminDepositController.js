
const mongoose = require("mongoose");
const Deposit = require("../models/DepositModel");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =====================================================
   GET ALL DEPOSIT REQUESTS
   SEARCH, FILTER AND PAGINATION
===================================================== */

exports.getAllDeposits = catchAsync(async (req, res) => {
  const {
    status,
    search = "",
    page = 1,
    limit = 10,
  } = req.query;

  const currentPage = Math.max(parseInt(page, 10) || 1, 1);

  const perPage = Math.min(
    Math.max(parseInt(limit, 10) || 10, 1),
    100
  );

  const filter = {};

  const allowedStatuses = [
    "pending",
    "under_review",
    "processing",
    "successful",
    "rejected",
    "cancelled",
  ];

  /* =========================================
     FILTER BY STATUS
  ========================================= */

  if (status) {
    if (!allowedStatuses.includes(status)) {
      throw new AppError(
        "Invalid deposit status filter.",
        400
      );
    }

    filter.status = status;
  }

  /* =========================================
     SEARCH BY DEPOSIT REFERENCE
     OR TRANSACTION HASH
  ========================================= */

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

  /* =========================================
     PAGINATION QUERY
  ========================================= */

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

  /* =========================================
     RESPONSE
  ========================================= */

  res.status(200).json({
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
});

/* =====================================================
   GET SINGLE DEPOSIT REQUEST
===================================================== */

exports.getDeposit = catchAsync(async (req, res) => {
  const { id } = req.params;

  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(
      "Invalid deposit ID.",
      400
    );
  }

  const deposit = await Deposit.findById(id)
    .populate("investor", "firstName lastName email phone role")
    .populate("wallet", "currency balance reservedBalance status")
    .populate("reviewedBy", "firstName lastName email role")
    .lean();

  if (!deposit) {
    throw new AppError(
      "Deposit request not found.",
      404
    );
  }

  res.status(200).json({
    status: "success",
    data: {
      deposit,
    },
  });
});
