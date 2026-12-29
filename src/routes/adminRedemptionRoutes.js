const express = require("express");

const adminRedemptionController = require("../controllers/adminRedemptionController");

const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

/* =========================================
   ADMIN AUTHENTICATION
========================================= */

router.use(authMiddleware.protect);
router.use(authMiddleware.restrictTo("admin"));

/* =========================================
   REDEMPTION MANAGEMENT
========================================= */

// Get all redemption requests
router.get("/", adminRedemptionController.getAllRedemptions);

// Get one redemption request
router.get("/:redemptionId", adminRedemptionController.getRedemption);

// Move a pending request into review
router.patch(
  "/:redemptionId/review",
  adminRedemptionController.reviewRedemption,
);

// Approve redemption and calculate payout
router.patch(
  "/:redemptionId/approve",
  adminRedemptionController.approveRedemption,
);

// Reject redemption and release reserved units
router.patch(
  "/:redemptionId/reject",
  adminRedemptionController.rejectRedemption,
);

// Start processing
router.patch(
  "/:redemptionId/process",
  adminRedemptionController.processRedemption,
);

// Complete payout and update accounting
router.patch(
  "/:redemptionId/complete",
  adminRedemptionController.completeRedemption,
);

module.exports = router;
