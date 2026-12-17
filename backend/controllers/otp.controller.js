// controllers/otp.controller.js

const jwt = require("jsonwebtoken");

const User = require("../models/User");
const Otp = require("../models/Otp");

const { successResponse, errorResponse } = require("../utils/responseHandler");

// VERIFY OTP
exports.verifyOtp = async (req, res) => {
  try {
    let { email, otp } = req.body; // ✅ let instead of const

    if (!email || !otp) {
      return errorResponse(res, "Email and OTP are required", 400);
    }

    // ✅ FIX 1: Normalize email (was missing — caused findOne to return null)
    email = email.toLowerCase().trim();

    const record = await Otp.findOne({ email });

    if (!record) {
      return errorResponse(res, "OTP expired or not found", 400);
    }

    // ✅ FIX 2: Manual expiry check (TTL index has ~60s delay)
    if (record.expiresAt < new Date()) {
      await Otp.deleteOne({ email });
      return errorResponse(res, "OTP has expired, please request a new one", 400);
    }

    if (record.otp.toString().trim() !== otp.toString().trim()) {
      return errorResponse(res, "Invalid OTP", 400);
    }

    // Get user
    const user = await User.findOne({ email });

    if (!user) {
      return errorResponse(res, "User not found", 404);
    }

    // 🗑️ moved to Trash while signing up
    if (user.trashedAt || user.deletedAt) {
      return errorResponse(res, "This account has been removed. Please contact support.", 403);
    }

    // // Mark verified
    // user.isVerified = true;
    // await user.save();

    // // Delete OTP
    // await Otp.deleteOne({ email });

    // Mark verified
    const wasAlreadyVerified = user.isVerified;
    user.isVerified = true;
    await user.save();

    // 👋 send welcome email once (only on first verification; best-effort)
    if (!wasAlreadyVerified) {
      const { sendWelcomeEmail } = require("../services/email.service");
      sendWelcomeEmail({ to: user.email, recipientName: user.fullName });
      const { sendCustomerWhatsAppNotification } = require("../services/customerNotification.service");
      sendCustomerWhatsAppNotification({
        user,
        event: "account_welcome",
        title: "Welcome to Zealtho",
        body: "Your account is ready. Open Zealtho to get started.",
      }).catch((err) => console.error("[WELCOME WHATSAPP ERROR]:", err.message));
    }

    // Delete OTP
    await Otp.deleteOne({ email });

    // Generate JWT
    const token = jwt.sign(
      { id: user._id },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    );

    return successResponse(
      res,
      {
        token,
        user: {
          id: user._id,
          email: user.email,
          isVerified: user.isVerified,
        },
      },
      "OTP verified successfully"
    );
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};
