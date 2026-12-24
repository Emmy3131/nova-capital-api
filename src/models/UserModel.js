const mongoose = require("mongoose");
const validator = require("validator");
const bcrypt = require("bcryptjs");

const userSchema = new mongoose.Schema(
  {
    firstName: {
      type: String,
      required: [true, "Please provide your first name."],
      trim: true,
      maxlength: [50, "First name cannot exceed 50 characters."],
    },

    lastName: {
      type: String,
      required: [true, "Please provide your last name."],
      trim: true,
      maxlength: [50, "Last name cannot exceed 50 characters."],
    },

    email: {
      type: String,
      required: [true, "Please provide your email address."],
      unique: true,
      lowercase: true,
      trim: true,
      validate: {
        validator: (value) => validator.isEmail(value),
        message: "Please provide a valid email address.",
      },
    },

    phone: {
      type: String,
      required: [true, "Please provide your phone number."],
      trim: true,
      maxlength: [20, "Phone number is too long."],
    },

    password: {
      type: String,
      required: [true, "Please provide a password."],
      minlength: [8, "Password must contain at least 8 characters."],
      select: false,
      validate: {
        validator: function (value) {
          return /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/.test(
            value,
          );
        },
        message:
          "Password must contain uppercase and lowercase letters, a number, and a special character.",
      },
    },

    role: {
      type: String,
      enum: ["investor", "admin"],
      default: "investor",
    },

    status: {
      type: String,
      enum: ["active", "suspended", "pending"],
      default: "active",
    },

    isEmailVerified: {
      type: Boolean,
      default: false,
    },

    // Password recovery fields.
    passwordResetToken: {
      type: String,
      select: false,
    },

    passwordResetExpires: {
      type: Date,
      select: false,
    },

    passwordChangedAt: Date,

    tokenVersion: {
      type: Number,
      default: 0,
    },

    lastLoginAt: Date,

    // Investor account preferences.
    settings: {
      language: {
        type: String,
        enum: ["English"],
        default: "English",
      },

      currency: {
        type: String,
        enum: ["USD"],
        default: "USD",
      },

      timezone: {
        type: String,
        default: "Africa/Lagos",
      },

      emailNotifications: {
        type: Boolean,
        default: true,
      },

      depositAlerts: {
        type: Boolean,
        default: true,
      },

      withdrawalAlerts: {
        type: Boolean,
        default: true,
      },

      investmentAlerts: {
        type: Boolean,
        default: true,
      },

      securityAlerts: {
        type: Boolean,
        default: true,
      },

      marketingEmails: {
        type: Boolean,
        default: false,
      },

      loginAlerts: {
        type: Boolean,
        default: true,
      },

      profileVisibility: {
        type: String,
        enum: ["private", "public"],
        default: "private",
      },

      compactMode: {
        type: Boolean,
        default: false,
      },
    },
  },
  {
    timestamps: true,

    toJSON: {
      transform: function (doc, ret) {
        delete ret.password;
        delete ret.passwordResetToken;
        delete ret.passwordResetExpires;
        delete ret.__v;
        return ret;
      },
    },

    toObject: {
      transform: function (doc, ret) {
        delete ret.password;
        delete ret.passwordResetToken;
        delete ret.passwordResetExpires;
        delete ret.__v;
        return ret;
      },
    },
  },
);

/* =========================================
   HASH PASSWORD BEFORE SAVING
========================================= */

userSchema.pre("save", async function () {
  if (!this.isModified("password")) return;

  this.password = await bcrypt.hash(this.password, 12);

  if (!this.isNew) {
    this.passwordChangedAt = new Date(Date.now() - 1000);
  }
});

/* =========================================
   COMPARE PASSWORDS DURING LOGIN
========================================= */

userSchema.methods.comparePassword = async function (candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

/* =========================================
   CREATE USER MODEL
========================================= */

const User = mongoose.model("User", userSchema);

module.exports = User;
