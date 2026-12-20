const dotenv = require("dotenv");

// Load environment variables first.
dotenv.config();

const app = require("./app");
const connectDB = require("./config/DB");
const { verifyEmailConnection } = require("./utils/email");

/* =========================================
   START SERVER
========================================= */

const PORT = process.env.PORT || 6000;

const startServer = async () => {
  try {
    // Connect to MongoDB before starting HTTP server.
    await connectDB();

    // Verify Gmail SMTP connection.
    try {
      await verifyEmailConnection();
      console.log("Nova Capital email service connected successfully.");
    } catch (emailError) {
      console.error("Email service connection failed:");
      console.error(emailError.message);
    }

    const server = app.listen(PORT, () => {
      console.log(`Nova Capital API running on port ${PORT}`);
      console.log(`Environment: ${process.env.NODE_ENV}`);
    });

    // Graceful shutdown.
    const shutdown = async (signal) => {
      console.log(`${signal} received. Shutting down...`);

      server.close(async () => {
        const mongoose = require("mongoose");

        await mongoose.connection.close();

        console.log("MongoDB connection closed.");
        process.exit(0);
      });
    };

    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
  } catch (error) {
    console.error("Failed to start Nova Capital API:");
    console.error(error.message);

    process.exit(1);
  }
};

startServer();
