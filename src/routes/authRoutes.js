const express = require("express");

const authController = require("../controllers/authController");
const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

/* =========================================
   PUBLIC AUTHENTICATION ROUTES
========================================= */

// Investor registration
router.post("/register", authController.register);

// Login
router.post("/login", authController.login);

// Request password reset
router.post("/forgot-password", authController.forgotPassword);

// Reset password using email token
router.patch("/reset-password/:token", authController.resetPassword);

/* =========================================
   PROTECTED AUTHENTICATION ROUTES
========================================= */

// Logout
router.post(
  "/logout",
  authMiddleware.protect,
  authController.logout
);

// Change password (Admin and Investor)
router.patch(
  "/change-password",
  authMiddleware.protect,
  authController.changePassword
);

module.exports = router;
