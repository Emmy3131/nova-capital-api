const dotenv = require("dotenv");

// Load environment variables first
dotenv.config();

const app = require("./app");
const connectDB = require("./config/DB");

/* =========================================
   START SERVER
========================================= */

const PORT = process.env.PORT || 6000;

const startServer = async () => {
  try {
    // Connect to MongoDB before starting HTTP server
    await connectDB();

    const server = app.listen(PORT, () => {
      console.log(`Nova Capital API running on port ${PORT}`);

      console.log(`Environment: ${process.env.NODE_ENV}`);
    });

    // Graceful shutdown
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
