const jwt = require("jsonwebtoken");
const User = require("../models/UserModel");

/* =========================================
   PROTECT ROUTES
========================================= */

exports.protect = async (req, res, next) => {
  try {
    let token;

    // Accept Bearer token.
    if (
      req.headers.authorization &&
      req.headers.authorization.startsWith("Bearer ")
    ) {
      token = req.headers.authorization.split(" ")[1];
    }

    // Also support authentication cookies.
    if (!token && req.cookies && req.cookies.jwt) {
      token = req.cookies.jwt;
    }

    if (!token) {
      return res.status(401).json({
        status: "fail",
        message: "You are not logged in. Please log in first.",
      });
    }

    if (!process.env.JWT_SECRET) {
      throw new Error("JWT_SECRET is not configured.");
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const currentUser = await User.findById(decoded.id);

    if (!currentUser) {
      return res.status(401).json({
        status: "fail",
        message: "The account associated with this token no longer exists.",
      });
    }

    if (currentUser.status !== "active") {
      return res.status(403).json({
        status: "fail",
        message: "Your account is not active.",
      });
    }

    // Reject revoked or outdated tokens.
    if (decoded.tokenVersion !== currentUser.tokenVersion) {
      return res.status(401).json({
        status: "fail",
        message: "Your session has expired. Please log in again.",
      });
    }

    req.user = currentUser;

    next();
  } catch (error) {
    if (
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError"
    ) {
      return res.status(401).json({
        status: "fail",
        message: "Invalid or expired authentication token.",
      });
    }

    console.error("Authentication error:", error);

    return res.status(500).json({
      status: "error",
      message: "Authentication failed.",
    });
  }
};

/* =========================================
   RESTRICT ACCESS BY ROLE
========================================= */

exports.restrictTo = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        status: "fail",
        message: "You do not have permission to perform this action.",
      });
    }

    next();
  };
};
