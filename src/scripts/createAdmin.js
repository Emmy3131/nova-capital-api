const dotenv = require("dotenv");
const mongoose = require("mongoose");

dotenv.config();

const User = require("../models/UserModel");

/* =========================================
   CREATE INITIAL ADMINISTRATOR
========================================= */

const createAdmin = async () => {
  try {
    // Check required environment variables.
    const {
      ADMIN_FIRST_NAME,
      ADMIN_LAST_NAME,
      ADMIN_EMAIL,
      ADMIN_PHONE,
      ADMIN_PASSWORD,
    } = process.env;

    if (
      !ADMIN_FIRST_NAME ||
      !ADMIN_LAST_NAME ||
      !ADMIN_EMAIL ||
      !ADMIN_PHONE ||
      !ADMIN_PASSWORD
    ) {
      throw new Error(
        "Missing administrator details in environment variables.",
      );
    }

    if (!process.env.MONGODB_URI) {
      throw new Error("MONGODB_URI is not configured.");
    }

    // Connect to MongoDB.
    await mongoose.connect(process.env.MONGODB_URI);

    console.log("Connected to MongoDB.");

    // Prevent creating another initial administrator.
    const existingAdmin = await User.findOne({ role: "admin" });

    if (existingAdmin) {
      console.log("An administrator account already exists. Setup cancelled.");
      return;
    }

    // Create administrator account.
    const admin = await User.create({
      firstName: ADMIN_FIRST_NAME.trim(),
      lastName: ADMIN_LAST_NAME.trim(),
      email: ADMIN_EMAIL.trim().toLowerCase(),
      phone: ADMIN_PHONE.trim(),
      password: ADMIN_PASSWORD,
      role: "admin",
      status: "active",
    });

    console.log("\nAdministrator account created successfully.");
    console.log({
      id: admin._id,
      name: `${admin.firstName} ${admin.lastName}`,
      email: admin.email,
      role: admin.role,
      status: admin.status,
    });
  } catch (error) {
    console.error("\nAdministrator setup failed:");
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
    console.log("MongoDB connection closed.");
  }
};

createAdmin();
