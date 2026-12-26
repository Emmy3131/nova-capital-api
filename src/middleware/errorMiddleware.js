const AppError = require("../utils/AppError");

/* =========================================
   HANDLE MONGOOSE ERRORS
========================================= */

const handleCastErrorDB = (err) => {
  const message = `Invalid ${err.path}: ${err.value}.`;

  return new AppError(message, 400);
};

const handleDuplicateFieldsDB = (err) => {
  const value = err.keyValue
    ? Object.values(err.keyValue).join(", ")
    : "Duplicate value";

  return new AppError(
    `Duplicate field value: ${value}. Please use another value.`,
    409
  );
};

const handleValidationErrorDB = (err) => {
  const errors = Object.values(err.errors || {}).map(
    (item) => item.message
  );

  const message = errors.length
    ? `Invalid input: ${errors.join(". ")}`
    : "Invalid database input.";

  return new AppError(message, 400);
};

/* =========================================
   HANDLE JWT ERRORS
========================================= */

const handleJWTError = () =>
  new AppError("Invalid authentication token. Please log in again.", 401);

const handleJWTExpiredError = () =>
  new AppError("Your authentication token has expired. Please log in again.", 401);

/* =========================================
   SEND DEVELOPMENT ERROR
========================================= */

const sendErrorDev = (err, res) => {
  res.status(err.statusCode || 500).json({
    status: err.status || "error",
    message: err.message,
    error: err,
    stack: err.stack,
  });
};

/* =========================================
   SEND PRODUCTION ERROR
========================================= */

const sendErrorProd = (err, res) => {
  // Operational errors are safe to send to clients.
  if (err.isOperational) {
    return res.status(err.statusCode).json({
      status: err.status,
      message: err.message,
    });
  }

  // Unexpected errors must not expose internal details.
  console.error("UNEXPECTED ERROR:", err);

  return res.status(500).json({
    status: "error",
    message: "Something went wrong. Please try again later.",
  });
};

/* =========================================
   GLOBAL ERROR HANDLER
========================================= */

const globalErrorHandler = (err, req, res, next) => {
  // If headers have already been sent, delegate to Express.
  if (res.headersSent) {
    return next(err);
  }

  let error = { ...err };

  error.message = err.message;
  error.name = err.name;
  error.stack = err.stack;
  error.statusCode = err.statusCode || 500;

  // Mongoose invalid ObjectId / cast error.
  if (error.name === "CastError") {
    error = handleCastErrorDB(error);
  }

  // MongoDB duplicate key error.
  if (error.code === 11000) {
    error = handleDuplicateFieldsDB(error);
  }

  // Mongoose schema validation error.
  if (error.name === "ValidationError") {
    error = handleValidationErrorDB(error);
  }

  // Invalid JWT.
  if (error.name === "JsonWebTokenError") {
    error = handleJWTError();
  }

  // Expired JWT.
  if (error.name === "TokenExpiredError") {
    error = handleJWTExpiredError();
  }

  // Handle malformed JSON.
  if (
    error.type === "entity.parse.failed" &&
    error.status === 400
  ) {
    error = new AppError("Invalid JSON request body.", 400);
  }

  if (process.env.NODE_ENV === "development") {
    return sendErrorDev(error, res);
  }

  return sendErrorProd(error, res);
};

module.exports = globalErrorHandler;
