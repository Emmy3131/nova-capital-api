const express = require("express");

const adminStrategyController = require("../controllers/adminStrategyController");
const adminPoolValuationController = require("../controllers/adminPoolValuationController");
const adminPositionValuationController = require("../controllers/adminPositionValuationController");
const adminTradeController = require("../controllers/adminTradeController");

const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

/* =========================================
   ADMIN AUTHENTICATION AND AUTHORIZATION
========================================= */

router.use(authMiddleware.protect);
router.use(authMiddleware.restrictTo("admin"));

/* =========================================
   STRATEGY MANAGEMENT
========================================= */

// Create a strategy
router.post("/", adminStrategyController.createStrategy);

// Get all strategies
router.get("/", adminStrategyController.getAllStrategies);

/* =========================================
   ADMIN TRADE MANAGEMENT
========================================= */

// List all trades
router.get("/trades", adminTradeController.getAllTrades);

// Create a trade draft
router.post("/trades", adminTradeController.createTrade);

// Get one trade
router.get("/trades/:tradeId", adminTradeController.getTrade);

// Post a trade
router.patch("/trades/:tradeId/post", adminTradeController.postTrade);

// Reverse a posted trade
router.patch("/trades/:tradeId/reverse", adminTradeController.reverseTrade);

router.get(
  "/pools/:poolId/positions",
  adminPositionValuationController.getPoolOpenPositions,
);

// Update market prices and recalculate open position values
router.patch(
  "/pools/:poolId/positions/valuation",
  adminPositionValuationController.recordPositionValuations,
);

// Record strategy pool valuation
router.patch(
  "/pools/:poolId/valuation",
  adminPoolValuationController.recordPoolValuation,
);

// Get one strategy and its pool
router.get("/:id", adminStrategyController.getStrategy);

// Update strategy details
router.patch("/:id", adminStrategyController.updateStrategy);

// Activate a strategy
router.patch("/:id/activate", adminStrategyController.activateStrategy);

// Pause a strategy
router.patch("/:id/pause", adminStrategyController.pauseStrategy);

// Close a strategy
router.patch("/:id/close", adminStrategyController.closeStrategy);

// Feature a strategy
router.patch("/:id/feature", adminStrategyController.featureStrategy);

// Remove strategy from featured list
router.patch("/:id/unfeature", adminStrategyController.unfeatureStrategy);

module.exports = router;
