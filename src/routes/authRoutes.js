
const express = require("express");

const authController = require("../controllers/authController");
const authMiddleware = require("../middleware/authmiddleware");

const router = express.Router();

// Public routes.
router.post("/register", authController.register);
router.post("/login", authController.login);

// Protected routes.
router.post(
  "/logout",
  authMiddleware.protect,
  authController.logout
);

module.exports = router;
