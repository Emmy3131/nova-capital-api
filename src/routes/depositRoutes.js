const express = require("express");

const depositController = require("../controllers/depositController");
const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

/* =========================================
   CREATE DEPOSIT REQUEST
========================================= */

router.post(
  "/",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  depositController.createDepositRequest,
);

/* =========================================
   GET MY DEPOSIT HISTORY
========================================= */

router.get(
  "/my-deposits",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  depositController.getMyDeposits,
);

/* =========================================
   GET SINGLE DEPOSIT
========================================= */

router.get(
  "/my-deposits/:id",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  depositController.getMyDeposit,
);

/* =========================================
   CANCEL PENDING DEPOSIT
========================================= */

router.patch(
  "/my-deposits/:id/cancel",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  depositController.cancelMyDeposit,
);

router.patch(
  "/my-deposits/:id/payment-details",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  depositController.submitPaymentDetails,
);

router.get(
  "/payment-methods",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  depositController.getAvailablePaymentMethods
);

module.exports = router;
