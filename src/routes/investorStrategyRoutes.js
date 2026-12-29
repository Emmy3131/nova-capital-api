const express = require("express");

const investorStrategyController = require("../controllers/investorStrategyController");
const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

/* =========================================
   INVESTOR AUTHENTICATION
========================================= */

router.use(authMiddleware.protect);
router.use(authMiddleware.restrictTo("investor"));

/* =========================================
   INVESTMENT STRATEGY ROUTES
========================================= */

// Get all active investment strategies
router.get(
  "/",
  investorStrategyController.getActiveStrategies
);

// Get one active investment strategy
router.get(
  "/:id",
  investorStrategyController.getActiveStrategy
);

module.exports = router;
