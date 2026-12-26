const AppError = require("../utils/AppError");

const notFoundMiddleware = (req, res, next) => {
  next(
    new AppError(
      `Cannot find ${req.originalUrl} on this server.`,
      404
    )
  );
};

module.exports = notFoundMiddleware;
