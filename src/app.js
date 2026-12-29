const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const cookieParser = require("cookie-parser");
const rateLimit = require("express-rate-limit");

const authRoutes = require("./routes/authRoutes");
const investorRoutes = require("./routes/investorRoutes");
const adminRoutes = require("./routes/adminRoutes");
const investorManagementRoutes = require("./routes/investorManagementRoutes");
const walletRoutes = require("./routes/walletRoutes");
const depositRoutes = require("./routes/depositRoutes");

const adminStrategyRoutes = require("./routes/adminStrategyRoutes");
const investorStrategyRoutes = require("./routes/investorStrategyRoutes");
const investorInvestmentRoutes = require("./routes/investorInvestmentRoutes");
const investorRedemptionRoutes = require("./routes/investorRedemptionRoutes");
const adminRedemptionRoutes = require("./routes/adminRedemptionRoutes");
const adminInvestmentRoutes = require("./routes/adminInvestmentRoutes");

// GLOBAL ERROR MIDDLEWARE
const notFoundMiddleware = require("./middleware/notFoundMiddleware");
const errorMiddleware = require("./middleware/errorMiddleware");

const app = express();

/* =========================================
   CORS CONFIGURATION
========================================= */

const configuredOrigins = (process.env.CLIENT_URL || "")
  .split(",")
  .map((origin) => origin.trim().replace(/\/$/, ""))
  .filter(Boolean);

const allowedOrigins = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "https://nova-capital-vert.vercel.app",
  ...configuredOrigins,
];

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin) {
      return callback(null, true);
    }

    const normalizedOrigin = origin.replace(/\/$/, "");

    if (allowedOrigins.includes(normalizedOrigin)) {
      return callback(null, true);
    }

    return callback(new Error("Origin not allowed by Nova Capital CORS."));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
};

app.use(helmet());
app.use(cors(corsOptions));

/* =========================================
   REQUEST PARSING
========================================= */

app.use(express.json({ limit: "10kb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

/* =========================================
   REQUEST LOGGING
========================================= */

if (process.env.NODE_ENV === "development") {
  app.use(morgan("dev"));
}

/* =========================================
   RATE LIMITING
========================================= */

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: {
    status: "fail",
    message: "Too many requests. Please try again later.",
  },
});

app.use("/api", limiter);

/* =========================================
   HEALTH CHECK
========================================= */

app.get("/api/health", (req, res) => {
  res.status(200).json({
    status: "success",
    message: "Nova Capital API is running.",
    environment: process.env.NODE_ENV,
    timestamp: new Date().toISOString(),
  });
});

/* =========================================
   API ROUTES
========================================= */

app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/investors", investorRoutes);
app.use("/api/v1/admin", adminRoutes);
app.use("/api/v1/admin/investors", investorManagementRoutes);
app.use("/api/v1/wallet", walletRoutes);
app.use("/api/v1/deposits", depositRoutes);

app.use("/api/v1/admin/strategies", adminStrategyRoutes);
app.use("/api/v1/investors/strategies", investorStrategyRoutes);
app.use("/api/v1/investors/investments", investorInvestmentRoutes);
app.use("/api/v1/investors/redemptions", investorRedemptionRoutes);
app.use("/api/v1/admin/redemptions", adminRedemptionRoutes);
app.use("/api/v1/admin/investments", adminInvestmentRoutes);

/* =========================================
   NOT FOUND MIDDLEWARE
   MUST COME AFTER ALL ROUTES
========================================= */

app.use(notFoundMiddleware);

/* =========================================
   GLOBAL ERROR HANDLER
   MUST BE THE LAST MIDDLEWARE
========================================= */

app.use(errorMiddleware);

/* =========================================
   EXPORT APPLICATION
========================================= */

module.exports = app;
