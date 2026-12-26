const jwt = require("jsonwebtoken");
const User = require("../models/UserModel");

const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

/* =========================================
   PROTECT ROUTES
========================================= */

exports.protect = catchAsync(async (req, res, next) => {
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
    throw new AppError(
      "You are not logged in. Please log in first.",
      401
    );
  }

  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not configured.");
  }

  let decoded;

  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (error) {
    if (
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError"
    ) {
      throw new AppError(
        "Invalid or expired authentication token.",
        401
      );
    }

    throw error;
  }

  const currentUser = await User.findById(decoded.id);

  if (!currentUser) {
    throw new AppError(
      "The account associated with this token no longer exists.",
      401
    );
  }

  if (currentUser.status !== "active") {
    throw new AppError(
      "Your account is not active.",
      403
    );
  }

  // Reject revoked or outdated tokens.
  if (decoded.tokenVersion !== currentUser.tokenVersion) {
    throw new AppError(
      "Your session has expired. Please log in again.",
      401
    );
  }

  req.user = currentUser;

  next();
});

/* =========================================
   RESTRICT ACCESS BY ROLE
========================================= */

exports.restrictTo = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(
        new AppError(
          "You do not have permission to perform this action.",
          403
        )
      );
    }

    next();
  };
};
