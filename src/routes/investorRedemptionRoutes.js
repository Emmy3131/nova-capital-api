const express = require("express");

const investorRedemptionController = require("../controllers/investorRedemptionController");

const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

/* =========================================
   INVESTOR AUTHENTICATION
========================================= */

router.use(authMiddleware.protect);
router.use(authMiddleware.restrictTo("investor"));

/* =========================================
   REDEMPTION REQUESTS
========================================= */

// Request partial or full redemption of an investment
router.post(
  "/investments/:investmentId",
  investorRedemptionController.requestRedemption,
);

// Get all redemption requests belonging to investor
router.get("/", investorRedemptionController.getMyRedemptions);

// Get one redemption request
router.get("/:redemptionId", investorRedemptionController.getMyRedemption);

// Cancel a pending redemption request
router.patch(
  "/:redemptionId/cancel",
  investorRedemptionController.cancelRedemption,
);

module.exports = router;
