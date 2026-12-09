const express = require("express");

const walletController = require("../controllers/walletController");
const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

/* =====================================================
   GET MY WALLET
===================================================== */

router.get(
  "/me",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  walletController.getMyWallet,
);

/* =====================================================
   GET MY WALLET TRANSACTIONS
===================================================== */

router.get(
  "/transactions",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  walletController.getMyTransactions,
);

module.exports = router;
