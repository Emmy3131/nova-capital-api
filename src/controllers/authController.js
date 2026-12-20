const User = require("../models/UserModel");
const Wallet = require("../models/WalletModel");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const { sendEmail } = require("../utils/email");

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
   ESCAPE HTML EMAIL CONTENT
========================================= */

const escapeHtml = (value = "") => {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };

    return entities[character];
  });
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

    const newUser = await User.create({
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      email: normalizedEmail,
      phone: phone.trim(),
      password,
      role: "investor",
    });

    try {
      await Wallet.create({
        investor: newUser._id,
        currency: "USD",
        balance: require("mongoose").Types.Decimal128.fromString("0.00"),
      });
    } catch (walletError) {
      await User.deleteOne({
        _id: newUser._id,
      });

      throw walletError;
    }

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
   LOGIN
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
   FORGOT PASSWORD
   ADMIN AND INVESTOR
========================================= */

exports.forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    if (!email || typeof email !== "string") {
      return res.status(400).json({
        status: "fail",
        message: "Please provide your email address.",
      });
    }

    if (!process.env.CLIENT_URL) {
      throw new Error("CLIENT_URL is not configured.");
    }

    const normalizedEmail = email.trim().toLowerCase();

    const user = await User.findOne({
      email: normalizedEmail,
      role: { $in: ["admin", "investor"] },
      status: "active",
    });

    // Do not reveal whether an email address has an account.
    if (!user) {
      return res.status(200).json({
        status: "success",
        message:
          "If an account exists for this email address, a password reset link has been sent.",
      });
    }

    // Generate a secure random reset token.
    const resetToken = crypto.randomBytes(32).toString("hex");

    // Store only the SHA-256 hash in the database.
    const hashedToken = crypto
      .createHash("sha256")
      .update(resetToken)
      .digest("hex");

    user.passwordResetToken = hashedToken;
    user.passwordResetExpires = new Date(Date.now() + 15 * 60 * 1000);

    await user.save({
      validateBeforeSave: false,
    });

    // Build the frontend reset URL.
    const resetUrl = `${process.env.CLIENT_URL.replace(/\/+$/, "")}/reset-password/${resetToken}`;

    const safeFirstName = escapeHtml(user.firstName);

    const emailHtml = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 30px; color: #1f2937;">
        <h2 style="color: #0f172a;">Nova Capital Password Reset</h2>

        <p>Hello ${safeFirstName},</p>

        <p>
          We received a request to reset the password associated with your
          Nova Capital account.
        </p>

        <p>
          Click the button below to choose a new password.
        </p>

        <p style="margin: 30px 0;">
          <a
            href="${resetUrl}"
            style="background: #0891b2; color: #ffffff; padding: 14px 24px; text-decoration: none; border-radius: 6px; display: inline-block;"
          >
            Reset My Password
          </a>
        </p>

        <p>
          This link expires in <strong>15 minutes</strong> and can only be used once.
        </p>

        <p>
          If you did not request a password reset, you can safely ignore this email.
        </p>

        <p style="margin-top: 30px;">
          Regards,<br />
          <strong>Nova Capital Security Team</strong>
        </p>
      </div>
    `;

    const emailText = `
Hello ${user.firstName},

We received a request to reset your Nova Capital account password.

Use the link below to reset your password:

${resetUrl}

This link expires in 15 minutes and can only be used once.

If you did not request this, please ignore this email.

Nova Capital Security Team
    `;

    try {
      await sendEmail({
        email: user.email,
        subject: "Nova Capital - Password Reset Request",
        message: emailText,
        html: emailHtml,
      });
    } catch (emailError) {
      // Remove the token if the email could not be sent.
      user.passwordResetToken = null;
      user.passwordResetExpires = null;

      await user.save({
        validateBeforeSave: false,
      });

      throw emailError;
    }

    return res.status(200).json({
      status: "success",
      message:
        "If an account exists for this email address, a password reset link has been sent.",
    });
  } catch (error) {
    console.error("Forgot Password Error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to process your password reset request. Please try again.",
    });
  }
};

/* =========================================
   RESET PASSWORD
   ADMIN AND INVESTOR
========================================= */

exports.resetPassword = async (req, res) => {
  try {
    const { newPassword, passwordConfirm } = req.body;
    const { token } = req.params;

    if (!token || !newPassword || !passwordConfirm) {
      return res.status(400).json({
        status: "fail",
        message:
          "Please provide your reset token, new password, and password confirmation.",
      });
    }

    if (newPassword !== passwordConfirm) {
      return res.status(400).json({
        status: "fail",
        message: "Passwords do not match.",
      });
    }

    const strongPassword =
      /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{10,}$/;

    if (!strongPassword.test(newPassword)) {
      return res.status(400).json({
        status: "fail",
        message:
          "Password must contain at least 10 characters, including uppercase and lowercase letters, a number, and a special character.",
      });
    }

    // Hash the supplied token to compare it with the stored hash.
    const hashedToken = crypto
      .createHash("sha256")
      .update(token)
      .digest("hex");

    const user = await User.findOne({
      passwordResetToken: hashedToken,
      passwordResetExpires: { $gt: new Date() },
      role: { $in: ["admin", "investor"] },
    }).select("+password +passwordResetToken +passwordResetExpires");

    if (!user) {
      return res.status(400).json({
        status: "fail",
        message:
          "This password reset link is invalid or has expired. Please request a new one.",
      });
    }

    if (user.status !== "active") {
      return res.status(403).json({
        status: "fail",
        message: "Your account is not active. Please contact support.",
      });
    }

    // Update the password and invalidate the reset link.
    user.password = newPassword;
    user.passwordResetToken = null;
    user.passwordResetExpires = null;

    // Invalidate all existing login sessions.
    user.tokenVersion += 1;

    await user.save();

    return res.status(200).json({
      status: "success",
      message:
        "Your password has been reset successfully. Please log in with your new password.",
    });
  } catch (error) {
    console.error("Reset Password Error:", error);

    if (error.name === "ValidationError") {
      const messages = Object.values(error.errors).map(
        (item) => item.message,
      );

      return res.status(400).json({
        status: "fail",
        message: messages[0],
      });
    }

    return res.status(500).json({
      status: "error",
      message: "Unable to reset your password. Please try again.",
    });
  }
};

/* =========================================
   CHANGE PASSWORD
   ADMIN AND INVESTOR
========================================= */

exports.changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword, passwordConfirm } = req.body;

    if (!currentPassword || !newPassword || !passwordConfirm) {
      return res.status(400).json({
        status: "fail",
        message:
          "Please provide your current password, new password, and confirmation.",
      });
    }

    if (newPassword !== passwordConfirm) {
      return res.status(400).json({
        status: "fail",
        message: "New password and confirmation do not match.",
      });
    }

    const strongPassword =
      /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{10,}$/;

    if (!strongPassword.test(newPassword)) {
      return res.status(400).json({
        status: "fail",
        message:
          "New password must contain at least 10 characters, including uppercase and lowercase letters, a number, and a special character.",
      });
    }

    if (currentPassword === newPassword) {
      return res.status(400).json({
        status: "fail",
        message:
          "Your new password must be different from your current password.",
      });
    }

    const user = await User.findById(req.user._id).select("+password");

    if (!user || !["admin", "investor"].includes(user.role)) {
      return res.status(404).json({
        status: "fail",
        message: "Account not found.",
      });
    }

    if (user.status !== "active") {
      return res.status(403).json({
        status: "fail",
        message: "Your account is not active.",
      });
    }

    const passwordIsCorrect = await user.comparePassword(currentPassword);

    if (!passwordIsCorrect) {
      return res.status(401).json({
        status: "fail",
        message: "Your current password is incorrect.",
      });
    }

    user.password = newPassword;
    user.tokenVersion += 1;

    await user.save();

    return res.status(200).json({
      status: "success",
      message:
        "Password changed successfully. Please log in again with your new password.",
    });
  } catch (error) {
    console.error("Change Password Error:", error);

    if (error.name === "ValidationError") {
      const messages = Object.values(error.errors).map(
        (item) => item.message,
      );

      return res.status(400).json({
        status: "fail",
        message: messages[0],
      });
    }

    return res.status(500).json({
      status: "error",
      message: "Unable to change password. Please try again.",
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
