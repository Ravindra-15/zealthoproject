// utils/referralCode.js
// Generates a short, unique, URL-safe referral code and ensures it's
// assigned to a user. Used at signup and lazily for older accounts.
// Also holds the referral rules shared by signup, purchase and the API.

const crypto = require("crypto");
const User = require("../models/User");
const ProgramSubscription = require("../models/ProgramSubscription");

// 🎁 Referrals are UNLIMITED (client, 31 Dec — the old cap of 24 is gone).
// Every REFERRALS_PER_CONSULT successful referrals also earn the referrer one
// free doctor consultation (3 → 1, 6 → 2 …), on top of the free Yoga T20 days.
const REFERRALS_PER_CONSULT = 3;

// 🔒 Only members with an ACTIVE PAID plan may refer (client, 31 Dec).
// A free trial doesn't count; a plan earned through referrals does (it is a
// paid-status Yoga T20 plan). Checked on the server wherever a referral is
// created or a referral link is handed out, so nobody without a plan can
// refer by calling the API directly.
const hasActivePaidPlan = async (userId, now = new Date()) =>
  !!(await ProgramSubscription.exists({
    customer: userId,
    isTrial: { $ne: true },
    status: "active",
    paymentStatus: { $ne: "failed" },
    startDate: { $lte: now },
    endDate: { $gt: now },
  }));

// 🧮 free consultations earned for this many successful referrals
const consultsForReferrals = (successful) =>
  Math.floor(Math.max(0, Number(successful) || 0) / REFERRALS_PER_CONSULT);

// 🎲 Random 8-char code (uppercase letters + digits, no ambiguous chars).
// crypto, not Math.random, so codes can't be predicted.
const makeCode = () => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
  let code = "";
  for (let i = 0; i < 8; i++) {
    code += chars[crypto.randomInt(chars.length)];
  }
  return code;
};

// 🔁 Generate a code guaranteed not to collide with an existing one
const generateUniqueCode = async () => {
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = makeCode();
    const exists = await User.exists({ referralCode: code });
    if (!exists) return code;
  }
  // extremely unlikely fallback
  return makeCode() + Date.now().toString(36).slice(-4).toUpperCase();
};

// ✅ Ensure a user has a referralCode; assign one if missing. Returns the code.
const ensureReferralCode = async (user) => {
  if (user.referralCode) return user.referralCode;
  const code = await generateUniqueCode();
  user.referralCode = code;
  await user.save();
  return code;
};

module.exports = {
  generateUniqueCode,
  ensureReferralCode,
  hasActivePaidPlan,
  consultsForReferrals,
  REFERRALS_PER_CONSULT,
};
