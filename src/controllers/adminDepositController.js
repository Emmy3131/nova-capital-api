
const Deposit = require("../models/DepositModel");

/* =====================================================
   GET ALL DEPOSIT REQUESTS
   SEARCH, FILTER AND PAGINATION
===================================================== */

exports.getAllDeposits = async (req, res) => {
  try {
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

    if (search.trim()) {
      const escapedSearch = search.trim().replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
      );

      filter.reference = new RegExp(escapedSearch, "i");
    }

    const skip = (currentPage - 1) * perPage;

    const [deposits, totalDeposits] = await Promise.all([
      Deposit.find(filter)
        .populate(
          "investor",
          "firstName lastName email phone role"
        )
        .populate(
          "wallet",
          "currency balance status"
        )
        .populate(
          "reviewedBy",
          "firstName lastName email role"
        )
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(perPage),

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
    const deposit = await Deposit.findById(req.params.id)
      .populate(
        "investor",
        "firstName lastName email phone role"
      )
      .populate(
        "wallet",
        "currency balance status"
      )
      .populate(
        "reviewedBy",
        "firstName lastName email role"
      );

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
    if (error.name === "CastError") {
      return res.status(400).json({
        status: "fail",
        message: "Invalid deposit ID.",
      });
    }

    console.error("Get deposit error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve deposit request.",
    });
  }
};
