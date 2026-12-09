const User = require("../models/UserModel");
const Wallet = require("../models/WalletModel");
const jwt = require("jsonwebtoken");

/* =========================================
   CREATE JWT TOKEN
========================================= */

const signToken = (userId, tokenVersion = 0) => {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not configured.");
  }

  return jwt.sign(
    {
      id: userId,
      tokenVersion,
    },
    process.env.JWT_SECRET,
    {
      expiresIn: process.env.JWT_EXPIRES_IN || "90d",
    },
  );
};

/* =========================================
   INVESTOR REGISTRATION
========================================= */

exports.register = async (req, res) => {
  try {
    const { firstName, lastName, email, phone, password, passwordConfirm } =
      req.body;

    if (
      !firstName ||
      !lastName ||
      !email ||
      !phone ||
      !password ||
      !passwordConfirm
    ) {
      return res.status(400).json({
        status: "fail",
        message: "Please provide all required registration details.",
      });
    }

    if (password !== passwordConfirm) {
      return res.status(400).json({
        status: "fail",
        message: "Passwords do not match.",
      });
    }

    const strongPassword =
      /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{10,}$/;

    if (!strongPassword.test(password)) {
      return res.status(400).json({
        status: "fail",
        message:
          "Password must contain at least 10 characters, including uppercase and lowercase letters, a number, and a special character.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    const existingUser = await User.findOne({
      email: normalizedEmail,
    });

    if (existingUser) {
      return res.status(409).json({
        status: "fail",
        message: "An account with this email address already exists.",
      });
    }

    /* =====================================
       CREATE INVESTOR ACCOUNT
    ===================================== */

    const newUser = await User.create({
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      email: normalizedEmail,
      phone: phone.trim(),
      password,
      role: "investor",
    });

    /* =====================================
       CREATE INVESTOR WALLET
    ===================================== */

    try {
      await Wallet.create({
        investor: newUser._id,
        currency: "USD",
        balance: require("mongoose").Types.Decimal128.fromString("0.00"),
      });
    } catch (walletError) {
      // Remove the newly created investor if wallet creation fails.
      await User.deleteOne({
        _id: newUser._id,
      });

      throw walletError;
    }

    /* =====================================
       GENERATE AUTHENTICATION TOKEN
    ===================================== */

    const token = signToken(newUser._id, newUser.tokenVersion);

    return res.status(201).json({
      status: "success",
      message:
        "Your Nova Capital investor account and USD wallet have been created successfully.",
      token,
      data: {
        user: newUser,
      },
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        status: "fail",
        message: "An account with this email address already exists.",
      });
    }

    if (error.name === "ValidationError") {
      const messages = Object.values(error.errors).map((item) => item.message);

      return res.status(400).json({
        status: "fail",
        message: messages[0],
        errors: messages,
      });
    }

    console.error("Registration error:", error);

    return res.status(500).json({
      status: "error",
      message: "Something went wrong during registration.",
    });
  }
};

/* =========================================
   INVESTOR LOGIN
========================================= */

exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        status: "fail",
        message: "Please provide your email address and password.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    const user = await User.findOne({
      email: normalizedEmail,
    }).select("+password");

    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({
        status: "fail",
        message: "Incorrect email address or password.",
      });
    }

    if (user.status !== "active") {
      return res.status(403).json({
        status: "fail",
        message:
          "Your account is not currently active. Please contact support.",
      });
    }

    const token = signToken(user._id, user.tokenVersion);

    user.lastLoginAt = new Date();

    await user.save({
      validateBeforeSave: false,
    });

    return res.status(200).json({
      status: "success",
      message: "Login successful.",
      token,
      data: {
        user,
      },
    });
  } catch (error) {
    console.error("Login error:", error);

    return res.status(500).json({
      status: "error",
      message: "Something went wrong during login.",
    });
  }
};

/* =========================================
   LOGOUT
========================================= */

exports.logout = async (req, res) => {
  try {
    req.user.tokenVersion += 1;

    await req.user.save({
      validateBeforeSave: false,
    });

    res.clearCookie("jwt", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
    });

    return res.status(200).json({
      status: "success",
      message: "You have logged out successfully.",
    });
  } catch (error) {
    console.error("Logout error:", error);

    return res.status(500).json({
      status: "error",
      message: "Logout failed. Please try again.",
    });
  }
};
