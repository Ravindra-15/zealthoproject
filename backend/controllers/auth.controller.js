// controllers/auth.controller.js

const bcrypt = require("bcryptjs");

const User = require("../models/User");
const Otp = require("../models/Otp");

const sendEmail = require("../services/email.service");
const { generateOtp } = require("../utils/generateOtp");
const { successResponse, errorResponse } = require("../utils/responseHandler");
const Referral = require("../models/Referral");
const ReferralSetting = require("../models/ReferralSetting");
const {
  generateUniqueCode,
  hasActivePaidPlan,
} = require("../utils/referralCode");

// 🏷️ programs a referral link can come from (anything else is stored as "zealtho")
const REF_PROGRAMS = ["zealtho", "yogat20", "diabmukt", "mommyfit", "slimfitter"];
const REF_CODE_RE = /^[A-Z0-9]{6,16}$/;
const digitsOnly = (v) => String(v || "").replace(/\D/g, "");

// 🔗 Create a pending referral if a valid ref code was used (best-effort, never blocks signup)
const { accountBlock, phoneHeldByTrashed } = require("../services/userTrash.service");

// 🗑️ an email / mobile held by an account in Trash can't sign up
const TRASHED_EMAIL_MESSAGE =
  "An account with this email was recently removed. Please contact support to get it back.";
const TRASHED_PHONE_MESSAGE =
  "This mobile number belongs to an account that was recently removed. Please contact support.";

const attachReferral = async (newUser, refCode) => {
  try {
    // 🛡️ only a plain code string of the expected shape reaches the query
    // (an object like {"$ne": null} would otherwise match any user)
    if (typeof refCode !== "string") return;
    const code = refCode.trim().toUpperCase();
    if (!REF_CODE_RE.test(code)) return;
    if (newUser.referredBy) return; // already attached

    const referrer = await User.findOne({ referralCode: code });
    // ignore invalid codes or self-referral (and accounts in Trash / deleted / deactivated)
    if (!referrer || String(referrer._id) === String(newUser._id)) return;
    if (referrer.trashedAt || referrer.deletedAt || referrer.isActive === false) return;

    // 🔒 only members with an active paid plan can refer (client, 31 Dec) —
    // a link shared by someone without a plan is simply ignored
    if (!(await hasActivePaidPlan(referrer._id))) return;

    // 🚫 a second account of the same person (same mobile / WhatsApp) can't
    // be used to refer yourself
    const theirNumbers = [digitsOnly(referrer.phone), digitsOnly(referrer.whatsappNumber)].filter((n) => n.length >= 7);
    const myNumbers = [digitsOnly(newUser.phone), digitsOnly(newUser.whatsappNumber)].filter((n) => n.length >= 7);
    if (myNumbers.some((n) => theirNumbers.some((t) => t.endsWith(n) || n.endsWith(t)))) return;

    // don't double-create a referral for the same referee
    const already = await Referral.findOne({ referee: newUser._id });
    if (already) return;

    const rewardDays = await ReferralSetting.getRewardDays();

    newUser.referredBy = code;
    await newUser.save();

    await Referral.create({
      referrer: referrer._id,
      referee: newUser._id,
      programId: REF_PROGRAMS.includes(newUser._lastRefProgram) ? newUser._lastRefProgram : "zealtho",
      rewardDays,
      status: "pending",
    });
  } catch (err) {
    console.log("ATTACH REFERRAL ERROR:", err.message);
  }
};

const { OAuth2Client } = require("google-auth-library");
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

// 🔹 SIGNUP
exports.signup = async (req, res) => {
  try {
    let { email, password, phone, countryCode } = req.body;

    // 🔥 Normalize again (defensive coding)
    email = email.toLowerCase().trim();

    // 🔍 Check existing user
    let user = await User.findOne({ email });

    // 🗑️ email or mobile held by an account in Trash
    if (user?.trashedAt) return errorResponse(res, TRASHED_EMAIL_MESSAGE, 403);
    if (await phoneHeldByTrashed(phone, countryCode)) return errorResponse(res, TRASHED_PHONE_MESSAGE, 403);

    if (user && user.isVerified) {
      // 🚫 Deactivated accounts can't re-signup their way back in
      if (user.isActive === false) {
        return errorResponse(res, "This account has been deactivated. Contact support.", 403);
      }
      return errorResponse(res, "User already exists", 400);
    }

    // 🔐 Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    if (!user) {
      user = await User.create({
        email,
        password: hashedPassword,
        phone,
        countryCode,
        referralCode: await generateUniqueCode(), // own invite code
      });
      // 🔗 attach referral if friend signed up via a ref link
      user._lastRefProgram = req.body.refProgram;
      await attachReferral(user, req.body.ref);

      // 👋 welcome email for new Google users (best-effort)
      const { sendWelcomeEmail } = require("../services/email.service");
      sendWelcomeEmail({ to: user.email, recipientName: user.fullName });
      const { sendCustomerWhatsAppNotification } = require("../services/customerNotification.service");
      sendCustomerWhatsAppNotification({
        user,
        event: "account_welcome",
        title: "Welcome to Zealtho",
        body: "Your account is ready. Open Zealtho to get started.",
      }).catch((err) => console.error("[WELCOME WHATSAPP ERROR]:", err.message));
    }else {
      // Update unverified user
      user.password = hashedPassword;
      user.phone = phone;
      user.countryCode = countryCode;
      await user.save();
    }

    // 🔢 Generate OTP
    const otpCode = generateOtp();
 
    // 🧹 Remove old OTP
    await Otp.findOneAndDelete({ email, purpose: "signup" });

   // 💾 Save new OTP
    await Otp.create({
      email,
      otp: otpCode,
      purpose: "signup",
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    });

    // 📩 Send email
    await sendEmail(email, otpCode);

    return successResponse(
      res,
      { email },
      "OTP sent successfully"
    );

  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// 🔁 RESEND OTP

exports.resendOtp = async (req, res) => {
  try {
    let { email } = req.body;

    email = email.toLowerCase().trim();

    if (!email) {
      return errorResponse(res, "Email is required", 400);
    }

    const user = await User.findOne({ email });

    if (!user) {
      return errorResponse(res, "User not found", 404);
    }

    const blocked = accountBlock(user);
    if (blocked) return errorResponse(res, blocked.status === 403 ? TRASHED_EMAIL_MESSAGE : blocked.message, blocked.status);

    if (user.isVerified) {
      return errorResponse(res, "User already verified", 400);
    }

    // 🔢 Generate OTP
    const otpCode = generateOtp();

    // 🧹 Remove old OTP
    await Otp.findOneAndDelete({ email, purpose: "signup" });

    // 💾 Save new OTP
    await Otp.create({
      email,
      otp: otpCode,
      purpose: "signup",
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    });

    // 📩 Send email
    await sendEmail(email, otpCode);

    return successResponse(
      res,
      { email },
      "OTP resent successfully"
    );

  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// 🔹 LOGIN
exports.login = async (req, res) => {
  try {
    let { email, password } = req.body;

    email = email.toLowerCase().trim();

    const user = await User.findOne({ email }).select("+password");
    if (!user || !user.isVerified) {
      return errorResponse(res, "Invalid email or password", 401);
    }

    // 🗑️ in Trash
    if (user.trashedAt) {
      return errorResponse(res, "This account has been removed. Please contact support.", 403);
    }

    // 🚫 Block deactivated accounts (mirrors the Google-login check below)
    if (user.isActive === false) {
      return errorResponse(res, "Your account has been deactivated. Contact support.", 403);
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return errorResponse(res, "Invalid email or password", 401);
    }

    const jwt = require("jsonwebtoken");
    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: "7d" });

    return successResponse(
  res,
  {
    token,
    user: {
      id: user._id,
      email: user.email,
      fullName: user.fullName,
      nickName: user.nickName,
      dob: user.dob,
      country: user.country,
      city: user.city,
    },
  },
  "Login successful"
);

  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// 🔑 FORGOT PASSWORD — send reset OTP
exports.forgotPassword = async (req, res) => {
  try {
    let { email } = req.body;
    email = email.toLowerCase().trim();

    const user = await User.findOne({ email });

    // Don't reveal whether the email exists (accounts in Trash get no OTP either)
    if (!user || !user.isVerified || accountBlock(user)) {
      return successResponse(
        res,
        { email },
        "If an account exists, an OTP has been sent"
      );
    }

    const otpCode = generateOtp();

    await Otp.findOneAndDelete({ email, purpose: "reset" });

    await Otp.create({
      email,
      otp: otpCode,
      purpose: "reset",
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    });

    await sendEmail(email, otpCode);

    return successResponse(
      res,
      { email },
      "If an account exists, an OTP has been sent"
    );
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// 🔑 VERIFY RESET OTP — returns short-lived reset token
exports.verifyResetOtp = async (req, res) => {
  try {
    let { email, otp } = req.body;
    email = email.toLowerCase().trim();
    otp = otp.toString().trim();

    const record = await Otp.findOne({ email, purpose: "reset" });

    if (!record) {
      return errorResponse(res, "OTP expired or not found", 400);
    }

    if (record.expiresAt < new Date()) {
      await Otp.deleteOne({ _id: record._id });
      return errorResponse(res, "OTP has expired, please request a new one", 400);
    }

    if (record.otp.toString().trim() !== otp) {
      return errorResponse(res, "Invalid OTP", 400);
    }

    const user = await User.findOne({ email });
    if (!user) {
      return errorResponse(res, "User not found", 404);
    }
    const blocked = accountBlock(user);
    if (blocked) return errorResponse(res, blocked.message, blocked.status);

    // OTP consumed
    await Otp.deleteOne({ _id: record._id });

    const jwt = require("jsonwebtoken");
    const resetToken = jwt.sign(
      { id: user._id, purpose: "reset" },
      process.env.JWT_SECRET,
      { expiresIn: "10m" }
    );

    return successResponse(res, { resetToken }, "OTP verified");
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// 🔑 RESET PASSWORD — using reset token
exports.resetPassword = async (req, res) => {
  try {
    const { resetToken, password } = req.body;

    if (!resetToken) {
      return errorResponse(res, "Reset token is required", 400);
    }

    const jwt = require("jsonwebtoken");
    let decoded;
    try {
      decoded = jwt.verify(resetToken, process.env.JWT_SECRET);
    } catch {
      return errorResponse(res, "Reset link expired. Please try again.", 400);
    }

    if (decoded.purpose !== "reset") {
      return errorResponse(res, "Invalid reset token", 400);
    }

    const user = await User.findById(decoded.id).select("+password");
    if (!user) {
      return errorResponse(res, "User not found", 404);
    }
    const blocked = accountBlock(user);
    if (blocked) return errorResponse(res, blocked.message, blocked.status);

    // 🚫 New password cannot be the same as the old one
    const isSame = await bcrypt.compare(password, user.password);
    if (isSame) {
      return errorResponse(
        res,
        "New password cannot be the same as your old password",
        400
      );
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    user.password = hashedPassword;
    await user.save();

    return successResponse(res, {}, "Password reset successful");
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// 🔵 GOOGLE AUTH — signup + login via Google ID token
exports.googleAuth = async (req, res) => {
  try {
   const { credential, accessToken, mode } = req.body;

    if (!credential && !accessToken) {
      return errorResponse(res, "Google credential is required", 400);
    }

    let payload;

    if (credential) {
      // 🔐 ID-token flow — verify it's from Google + for our app
      try {
        const ticket = await googleClient.verifyIdToken({
          idToken: credential,
          audience: process.env.GOOGLE_CLIENT_ID,
        });
        payload = ticket.getPayload();
      } catch {
        return errorResponse(res, "Invalid Google token", 401);
      }
    } else {
      // 🔐 Access-token flow — fetch verified profile from Google
      try {
        const r = await fetch(
          "https://www.googleapis.com/oauth2/v3/userinfo",
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (!r.ok) throw new Error("bad token");
        payload = await r.json();
      } catch {
        return errorResponse(res, "Invalid Google token", 401);
      }
    }
    // 🛡️ Reject unverified Google emails
    if (!payload || !payload.email || !payload.email_verified) {
      return errorResponse(res, "Google account email not verified", 401);
    }

    const email = payload.email.toLowerCase().trim();
    const googleId = payload.sub;
    // Google name may contain dots/accents/numbers — model only allows letters+spaces.
    // Strip invalid chars; if nothing valid remains, leave empty for profile step.
    const rawName = payload.name || "";
    const fullName = rawName.replace(/[^a-zA-Z\s]/g, "").replace(/\s+/g, " ").trim();

    // 🔍 Find existing user by email
    let user = await User.findOne({ email });

    // 🔁 Same Google account, but a super admin has since changed this user's
    // email: sign them in to their account instead of creating an empty one.
    if (!user && googleId) {
      user = await User.findOne({ googleId });
    }

    if (user) {
      // 🗑️ in Trash (deleted accounts never match: their email + Google id are gone)
      if (user.trashedAt) {
        return errorResponse(res, mode === "signup" ? TRASHED_EMAIL_MESSAGE : "This account has been removed. Please contact support.", 403);
      }

      // 🚫 Block deactivated accounts
      if (user.isActive === false) {
        return errorResponse(res, "Account is deactivated", 403);
      }

      // 🙋 Already registered — the Signup page sends mode "signup", so don't
      // sign in silently there; the user is pointed to Login instead.
      if (mode === "signup") {
        return errorResponse(res, "You already have an account with this email. Please log in.", 409);
      }

      // Link Google to an existing local account (first Google login)
      if (user.provider !== "google" || !user.googleId) {
        user.provider = "google";
        user.googleId = googleId;
        if (!user.fullName && fullName) user.fullName = fullName;
      }

      // Google emails are verified — mark account verified
      if (!user.isVerified) user.isVerified = true;

      await user.save();
    } else {
      // 🆕 Create a fresh Google user (no password / phone needed)
      user = await User.create({
        email,
        provider: "google",
        googleId,
        fullName: fullName || undefined,
        isVerified: true,
        referralCode: await generateUniqueCode(), // own invite code
      });
      // 🔗 attach referral if friend signed up via a ref link
      user._lastRefProgram = req.body.refProgram;
      await attachReferral(user, req.body.ref);
    }

    // 🎫 Issue OUR jwt — same shape as normal login
    const jwt = require("jsonwebtoken");
    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, {
      expiresIn: "7d",
    });

    return successResponse(
      res,
      {
        token,
        user: {
          id: user._id,
          email: user.email,
          fullName: user.fullName,
          nickName: user.nickName,
          dob: user.dob,
          country: user.country,
          city: user.city,
        },
      },
      "Google authentication successful"
    );
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// for tests only — not a route
exports._attachReferral = attachReferral;
