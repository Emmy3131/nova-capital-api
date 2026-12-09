const User = require("../models/UserModel");

/* =========================================
   GET ADMIN PROFILE
========================================= */

exports.getMyProfile = async (req, res) => {
  try {
    const admin = await User.findById(req.user._id);

    if (!admin) {
      return res.status(404).json({
        status: "fail",
        message: "Administrator account not found.",
      });
    }

    return res.status(200).json({
      status: "success",
      message: "Administrator profile retrieved successfully.",
      data: { admin },
    });
  } catch (error) {
    console.error("Get admin profile error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve administrator profile.",
    });
  }
};

/* =========================================
   GET ADMIN DASHBOARD OVERVIEW
========================================= */

exports.getOverview = async (req, res) => {
  try {
    const [
      totalInvestors,
      activeInvestors,
      suspendedInvestors,
      pendingInvestors,
      totalAdmins,
      recentInvestors,
    ] = await Promise.all([
      User.countDocuments({ role: "investor" }),

      User.countDocuments({
        role: "investor",
        status: "active",
      }),

      User.countDocuments({
        role: "investor",
        status: "suspended",
      }),

      User.countDocuments({
        role: "investor",
        status: "pending",
      }),

      User.countDocuments({ role: "admin" }),

      User.find({ role: "investor" })
        .select("firstName lastName email phone status createdAt")
        .sort({ createdAt: -1 })
        .limit(5),
    ]);

    return res.status(200).json({
      status: "success",
      message: "Admin dashboard overview retrieved successfully.",
      data: {
        overview: {
          totalInvestors,
          activeInvestors,
          suspendedInvestors,
          pendingInvestors,
          totalAdmins,
        },
        recentInvestors,
      },
    });
  } catch (error) {
    console.error("Admin dashboard overview error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve dashboard overview.",
    });
  }
};
