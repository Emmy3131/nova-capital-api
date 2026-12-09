const express = require("express");

const adminController = require("../controllers/adminController");
const adminActivityController = require("../controllers/adminActivityController");
const adminDepositController = require("../controllers/adminDepositController");
const adminDepositReviewController = require("../controllers/adminDepositReviewController");

const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

/* =========================================
   ADMIN PROFILE AND OVERVIEW
========================================= */

router.get(
  "/me",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminController.getMyProfile,
);

router.get(
  "/overview",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminController.getOverview,
);

/* =========================================
   ADMIN ACTIVITY LOGS
========================================= */

router.get(
  "/activity-logs",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminActivityController.getActivityLogs,
);

/* =========================================
   DEPOSIT MANAGEMENT
========================================= */

router.get(
  "/deposits",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminDepositController.getAllDeposits,
);

router.get(
  "/deposits/:id",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminDepositController.getDeposit,
);

/* =========================================
   DEPOSIT REVIEW
========================================= */

router.patch(
  "/deposits/:id/review",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminDepositReviewController.startDepositReview,
);

router.patch(
  "/deposits/:id/reject",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminDepositReviewController.rejectDeposit,
);

module.exports = router;
