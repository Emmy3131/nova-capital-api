
const mongoose = require("mongoose");

const Deposit = require("../models/DepositModel");
const logAdminActivity = require("../utils/adminActivityLogger");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =====================================================
   RECORD DEPOSIT ACTIVITY

   AUDIT LOGGING IS BEST-EFFORT:
   A LOGGING FAILURE MUST NOT CANCEL THE MAIN ACTION.
===================================================== */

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
    console.error("Deposit activity logging failed:", error);
    return false;
  }
};

/* =====================================================
   VALIDATE DEPOSIT ID
===================================================== */

const validateDepositId = (id) => {
  return mongoose.isValidObjectId(id);
};

/* =====================================================
   START DEPOSIT REVIEW
===================================================== */

exports.startDepositReview = catchAsync(async (req, res) => {
  const { id } = req.params;

  if (!validateDepositId(id)) {
    throw new AppError("Invalid deposit ID.", 400);
  }

  const existingDeposit = await Deposit.findById(id);

  if (!existingDeposit) {
    throw new AppError("Deposit request not found.", 404);
  }

  if (existingDeposit.status !== "pending") {
    throw new AppError(
      `This deposit cannot be reviewed because its current status is ${existingDeposit.status}.`,
      400
    );
  }

  if (
    existingDeposit.paymentMethod === "crypto" &&
    !existingDeposit.transactionHash
  ) {
    throw new AppError(
      "A crypto transaction hash is required before reviewing this deposit.",
      400
    );
  }

  if (
    existingDeposit.paymentMethod !== "crypto" &&
    !existingDeposit.paymentReference
  ) {
    throw new AppError(
      "A payment reference is required before reviewing this deposit.",
      400
    );
  }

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
    }
  )
    .populate("investor", "firstName lastName email phone role")
    .populate("reviewedBy", "firstName lastName email role");

  if (!deposit) {
    throw new AppError(
      "This deposit has already been updated. Please refresh and try again.",
      409
    );
  }

  const auditLogged = await recordDepositActivity({
    req,
    deposit,
    action: "review_deposit",
    description: `Administrator started reviewing deposit ${deposit.reference}.`,
    changes: {
      status: {
        from: "pending",
        to: "under_review",
      },
    },
  });

  res.status(200).json({
    status: "success",
    message: "Deposit successfully moved to under review.",
    auditLogWarning: !auditLogged,
    data: {
      deposit,
    },
  });
});

/* =====================================================
   REJECT DEPOSIT
===================================================== */

exports.rejectDeposit = catchAsync(async (req, res) => {
  const { id } = req.params;
  const { failureReason } = req.body;

  if (!validateDepositId(id)) {
    throw new AppError("Invalid deposit ID.", 400);
  }

  if (
    typeof failureReason !== "string" ||
    !failureReason.trim()
  ) {
    throw new AppError(
      "A rejection reason is required.",
      400
    );
  }

  if (failureReason.trim().length > 500) {
    throw new AppError(
      "The rejection reason cannot exceed 500 characters.",
      400
    );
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
    }
  )
    .populate("investor", "firstName lastName email phone role")
    .populate("reviewedBy", "firstName lastName email role");

  if (!deposit) {
    const existingDeposit = await Deposit.findById(id);

    if (!existingDeposit) {
      throw new AppError("Deposit request not found.", 404);
    }

    throw new AppError(
      `This deposit cannot be rejected because its current status is ${existingDeposit.status}.`,
      400
    );
  }

  const auditLogged = await recordDepositActivity({
    req,
    deposit,
    action: "reject_deposit",
    description: `Administrator rejected deposit ${deposit.reference}.`,
    changes: {
      status: {
        from: "pending_or_under_review",
        to: "rejected",
      },
      failureReason: failureReason.trim(),
    },
  });

  res.status(200).json({
    status: "success",
    message: "Deposit request rejected successfully.",
    auditLogWarning: !auditLogged,
    data: {
      deposit,
    },
  });
});
