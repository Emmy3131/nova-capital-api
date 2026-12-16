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

const app = express();

/* =========================================
   CORS CONFIGURATION
========================================= */

// Supports comma-separated CLIENT_URL values.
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
    // Requests without an Origin header are allowed.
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
   AUTHENTICATION ROUTES
========================================= */

app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/investors", investorRoutes);
app.use("/api/v1/admin", adminRoutes);
app.use("/api/v1/admin/investors", investorManagementRoutes);
app.use("/api/v1/wallet", walletRoutes);
app.use("/api/v1/deposits", depositRoutes);

/* =========================================
   HANDLE UNKNOWN ROUTES
========================================= */

app.all("/{*splat}", (req, res) => {
  res.status(404).json({
    status: "fail",
    message: `Cannot find ${req.originalUrl} on this server.`,
  });
});

/* =========================================
   EXPORT APPLICATION
========================================= */

module.exports = app;
