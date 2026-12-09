const User = require("../models/UserModel");

/* =========================================
   GET INVESTOR PROFILE
========================================= */

exports.getMyProfile = async (req, res) => {
  try {
    const investor = await User.findById(req.user._id);

    if (!investor) {
      return res.status(404).json({
        status: "fail",
        message: "Investor account not found.",
      });
    }

    if (investor.role !== "investor") {
      return res.status(403).json({
        status: "fail",
        message: "This endpoint is only available to investors.",
      });
    }

    return res.status(200).json({
      status: "success",
      message: "Investor profile retrieved successfully.",
      data: {
        investor,
      },
    });
  } catch (error) {
    console.error("Get investor profile error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve investor profile.",
    });
  }
};
