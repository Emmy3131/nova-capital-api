const Deposit = require("../models/DepositModel");
const logAdminActivity = require("../utils/adminActivityLogger");

/* =========================================
   RECORD DEPOSIT ADMIN ACTIVITY
========================================= */

const recordDepositActivity = async ({
  req,
  deposit,
  action,
  description,
  changes,
}) => {
  try {
    await logAdminActivity({
      req,
      action,
      resourceType: "deposit",
      resourceId: deposit._id,
      description,
      changes,
    });

    return true;
  } catch (error) {
    console.error("Deposit Audit Logging Error:", error);
    return false;
  }
};

/* =========================================
   MOVE DEPOSIT TO UNDER REVIEW
========================================= */

exports.startDepositReview = async (req, res) => {
  try {
    const { id } = req.params;

    const deposit = await Deposit.findOneAndUpdate(
      {
        _id: id,
        status: "pending",
      },
      {
        $set: {
          status: "under_review",
          reviewedBy: req.user._id,
          reviewedAt: new Date(),
          adminNote: "Deposit request is under review.",
        },
      },
      {
        new: true,
        runValidators: true,
      },
    )
      .populate("investor", "firstName lastName email")
      .populate("reviewedBy", "firstName lastName email");

    if (!deposit) {
      const existingDeposit = await Deposit.findById(id);

      if (!existingDeposit) {
        return res.status(404).json({
          status: "error",
          message: "Deposit request not found.",
        });
      }

      return res.status(400).json({
        status: "error",
        message: `This deposit cannot enter review because its current status is ${existingDeposit.status}.`,
      });
    }

    const auditLogged = await recordDepositActivity({
      req,
      deposit,
      action: "review_deposit",
      description: `Administrator started reviewing deposit ${deposit.reference}.`,
      changes: [
        {
          field: "status",
          oldValue: "pending",
          newValue: "under_review",
        },
      ],
    });

    return res.status(200).json({
      status: "success",
      message: "Deposit successfully moved to under review.",
      auditLogWarning: !auditLogged,
      data: {
        deposit,
      },
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        status: "error",
        message: "Invalid deposit ID.",
      });
    }

    console.error("Start Deposit Review Error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to start deposit review.",
    });
  }
};

/* =========================================
   REJECT DEPOSIT
========================================= */

exports.rejectDeposit = async (req, res) => {
  try {
    const { id } = req.params;
    const { failureReason } = req.body;

    if (typeof failureReason !== "string" || !failureReason.trim()) {
      return res.status(400).json({
        status: "error",
        message: "Please provide a reason for rejecting this deposit.",
      });
    }

    if (failureReason.trim().length > 500) {
      return res.status(400).json({
        status: "error",
        message: "Rejection reason cannot exceed 500 characters.",
      });
    }

    const deposit = await Deposit.findOneAndUpdate(
      {
        _id: id,
        status: {
          $in: ["pending", "under_review"],
        },
      },
      {
        $set: {
          status: "rejected",
          reviewedBy: req.user._id,
          reviewedAt: new Date(),
          failureReason: failureReason.trim(),
        },
      },
      {
        new: true,
        runValidators: true,
      },
    )
      .populate("investor", "firstName lastName email")
      .populate("reviewedBy", "firstName lastName email");

    if (!deposit) {
      const existingDeposit = await Deposit.findById(id);

      if (!existingDeposit) {
        return res.status(404).json({
          status: "error",
          message: "Deposit request not found.",
        });
      }

      return res.status(400).json({
        status: "error",
        message: `This deposit cannot be rejected because its current status is ${existingDeposit.status}.`,
      });
    }

    const auditLogged = await recordDepositActivity({
      req,
      deposit,
      action: "reject_deposit",
      description: `Administrator rejected deposit ${deposit.reference}.`,
      changes: [
        {
          field: "status",
          oldValue: "pending_or_under_review",
          newValue: "rejected",
        },
        {
          field: "failureReason",
          newValue: failureReason.trim(),
        },
      ],
    });

    return res.status(200).json({
      status: "success",
      message: "Deposit request rejected successfully.",
      auditLogWarning: !auditLogged,
      data: {
        deposit,
      },
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        status: "error",
        message: "Invalid deposit ID.",
      });
    }

    console.error("Reject Deposit Error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to reject deposit request.",
    });
  }
};
