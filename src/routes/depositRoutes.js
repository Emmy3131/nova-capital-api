const express = require("express");

const depositController = require("../controllers/depositController");
const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

/* =====================================================
   CREATE DEPOSIT REQUEST
===================================================== */

router.post(
  "/",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  depositController.createDepositRequest,
);

/* =====================================================
   GET MY DEPOSIT REQUESTS
===================================================== */

router.get(
  "/my-deposits",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  depositController.getMyDeposits,
);

module.exports = router;
