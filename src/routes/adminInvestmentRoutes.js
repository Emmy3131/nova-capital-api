const express = require("express");

const adminInvestmentController = require(
  "../controllers/adminInvestmentController"
);

const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

/* =========================================
   ADMIN AUTHENTICATION
========================================= */

router.use(authMiddleware.protect);
router.use(authMiddleware.restrictTo("admin"));

/* =========================================
   INVESTMENT MANAGEMENT
========================================= */

// Investment statistics
router.get(
  "/statistics",
  adminInvestmentController.getInvestmentStatistics
);

// List all investments
router.get(
  "/",
  adminInvestmentController.getAllInvestments
);

// Get one investment
router.get(
  "/:investmentId",
  adminInvestmentController.getInvestment
);

module.exports = router;
