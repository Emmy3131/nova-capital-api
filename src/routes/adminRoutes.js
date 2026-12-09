
const express = require("express");

const adminController = require("../controllers/adminController");
const adminActivityController = require("../controllers/adminActivityController");
const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

/* =====================================================
   ADMIN PROFILE
===================================================== */

router.get(
  "/me",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminController.getMyProfile
);

/* =====================================================
   ADMIN DASHBOARD OVERVIEW
===================================================== */

router.get(
  "/overview",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminController.getOverview
);

/* =====================================================
   ADMIN ACTIVITY LOGS
===================================================== */

router.get(
  "/activity-logs",
  authMiddleware.protect,
  authMiddleware.restrictTo("admin"),
  adminActivityController.getActivityLogs
);

module.exports = router;
