const express = require("express");

const investorManagementController = require("../controllers/investorManagementController");
const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

/* =========================================
   PROTECTED INVESTOR MANAGEMENT ROUTES
========================================= */

// Get all investors
router.get(
  "/",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  investorManagementController.getAllInvestors,
);

// Update investor details
router.patch(
  "/:id",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  investorManagementController.updateInvestor
);

// Get one investor
router.get(
  "/:id",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  investorManagementController.getInvestor,
);

// Suspend investor
router.patch(
  "/:id/suspend",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  investorManagementController.suspendInvestor,
);

// Reactivate investor
router.patch(
  "/:id/reactivate",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  investorManagementController.reactivateInvestor,
);

module.exports = router;
