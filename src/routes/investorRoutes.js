const express = require("express");

const investorController = require("../controllers/investorController");
const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

/* =========================================
   PROTECTED INVESTOR ROUTES
========================================= */

// Only authenticated investors can access their profile.
router.get(
  "/me",
  authMiddleware.protect,
  authMiddleware.restrictTo("investor"),
  investorController.getMyProfile,
);

module.exports = router;
