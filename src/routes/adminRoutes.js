const express = require("express");

const adminController = require("../controllers/adminController");
const adminActivityController = require("../controllers/adminActivityController");
const adminDepositController = require("../controllers/adminDepositController");
const adminDepositReviewController = require("../controllers/adminDepositReviewController");
const adminDepositProcessingController = require("../controllers/adminDepositProcessingController");
const adminPaymentMethodController = require("../controllers/adminPaymentMethodController");
const adminWalletController = require("../controllers/adminWalletController");
const adminWalletAdjustmentController = require("../controllers/adminWalletAdjustmentController");
const adminWithdrawalController = require("../controllers/adminWithdrawalController");
const adminWithdrawalReviewController = require("../controllers/adminWithdrawalReviewController");
const adminAnalyticsController = require("../controllers/adminAnalytisController");
const adminSettingsController = require("../controllers/adminSettingsController");

const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

// ADMIN PROFILE
router.get(
  "/me",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminController.getMyProfile,
);

// ADMIN OVERVIEW
router.get(
  "/overview",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminController.getOverview,
);

// ADMIN ACTIVITY LOGS
router.get(
  "/activity-logs",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminActivityController.getActivityLogs,
);

// DEPOSIT MANAGEMENT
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

router.patch(
  "/deposits/:id/process",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminDepositProcessingController.processDeposit,
);

// PAYMENT METHOD MANAGEMENT
router.post(
  "/payment-methods",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminPaymentMethodController.createPaymentMethod,
);

router.get(
  "/payment-methods",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminPaymentMethodController.getAllPaymentMethods,
);

router.patch(
  "/payment-methods/:id",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminPaymentMethodController.updatePaymentMethod,
);

router.patch(
  "/payment-methods/:id/status",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminPaymentMethodController.updatePaymentMethodStatus,
);

// INVESTOR WALLET MANAGEMENT
// INVESTOR WALLET MANAGEMENT

// List all investor wallets
router.get(
  "/wallets",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWalletController.getAllInvestorWallets,
);

// All wallet transactions
router.get(
  "/wallets/transactions",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWalletController.getAllWalletTransactions,
);

// Individual investor wallet
router.get(
  "/wallets/:investorId",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWalletController.getInvestorWallet,
);

// Individual investor wallet transactions
router.get(
  "/wallets/:investorId/transactions",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWalletController.getInvestorWalletTransactions,
);

// Freeze wallet
router.patch(
  "/wallets/:investorId/freeze",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWalletController.freezeInvestorWallet,
);

// Unfreeze wallet
router.patch(
  "/wallets/:investorId/unfreeze",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWalletController.unfreezeInvestorWallet,
);

// Admin wallet adjustment
router.post(
  "/wallets/:investorId/adjust",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWalletAdjustmentController.adjustInvestorWallet,
);

// ADMIN WALLET ADJUSTMENTS
router.post(
  "/wallets/:investorId/adjust",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWalletAdjustmentController.adjustInvestorWallet,
);

// WITHDRAWAL MANAGEMENT
router.get(
  "/withdrawals",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWithdrawalController.getAllWithdrawals,
);

router.get(
  "/withdrawals/statistics",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWithdrawalController.getWithdrawalStatistics,
);

router.get(
  "/withdrawals/:id",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWithdrawalController.getWithdrawal,
);

router.patch(
  "/withdrawals/:id/review",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWithdrawalReviewController.startWithdrawalReview,
);

router.patch(
  "/withdrawals/:id/reject",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWithdrawalReviewController.rejectWithdrawal,
);

router.patch(
  "/withdrawals/:id/approve",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWithdrawalReviewController.approveWithdrawal,
);

router.patch(
  "/withdrawals/:id/process",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWithdrawalReviewController.processWithdrawal,
);

router.patch(
  "/withdrawals/:id/complete",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWithdrawalReviewController.completeWithdrawal,
);

router.patch(
  "/withdrawals/:id/fail",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWithdrawalReviewController.failWithdrawal,
);

router.get(
  "/withdrawals/:id/history",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminWithdrawalController.getWithdrawalHistory,
);

// ADMIN FINANCIAL ANALYTICS
router.get(
  "/analytics/financial",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminAnalyticsController.getFinancialAnalytics,
);

// ADMIN PLATFORM SETTINGS
router.get(
  "/settings",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminSettingsController.getAdminSettings,
);

router.patch(
  "/settings",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminSettingsController.updateAdminSettings,
);

module.exports = router;
