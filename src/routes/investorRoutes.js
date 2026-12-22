
const express = require("express");

const investorController = require("../controllers/investorController");
const withdrawalController = require("../controllers/withdrawalController");
const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

/* =========================================
   PROTECTED INVESTOR PROFILE
========================================= */

router.get(
  "/me",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  investorController.getMyProfile,
);

/* =========================================
   INVESTOR WITHDRAWAL ROUTES
========================================= */

// Create withdrawal request.
router.post(
  "/withdrawals",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  withdrawalController.createWithdrawal,
);

// Get investor withdrawal history.
router.get(
  "/withdrawals",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  withdrawalController.getMyWithdrawals,
);

// Get one withdrawal request.
router.get(
  "/withdrawals/:withdrawalId",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  withdrawalController.getMyWithdrawal,
);


/* =========================================
   CANCEL INVESTOR WITHDRAWAL
========================================= */

router.patch(
  "/withdrawals/:withdrawalId/cancel",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  withdrawalController.cancelMyWithdrawal,
);



module.exports = router;
