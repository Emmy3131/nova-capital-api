const express = require("express");

const investmentController = require("../controllers/investmentController");
const authMiddleware = require("../middleware/authmiddleware");
const investorInvestmentQueryController = require("../controllers/investorInvestmentQueryController");

const router = express.Router();

/* =========================================
   INVESTOR AUTHENTICATION
========================================= */

router.use(authMiddleware.protect);
router.use(authMiddleware.restrictTo("investor"));

/* =========================================
   INVESTMENT SUBSCRIPTION
========================================= */

// Subscribe to an active investment strategy
router.post("/", investmentController.subscribeToStrategy);

// Investor investment summary
router.get(
  "/summary",
  investorInvestmentQueryController.getMyInvestmentSummary,
);

// List investor investments
router.get("/", investorInvestmentQueryController.getMyInvestments);

// Get one investor investment
router.get("/:investmentId", investorInvestmentQueryController.getMyInvestment);

module.exports = router;
