/**
 * REFERRAL CONSULTATIONS (client, 31 Dec)
 * Every 3 successful referrals earn the referrer 1 free doctor consultation
 * (Yoga T20), on top of the free Yoga T20 days.
 *
 *  - earned  = floor(successful referrals / 3)   (counts earlier referrals too)
 *  - issued  = User.referralConsultsIssued
 *  - the gap is issued as FreeConsultCards when the member has Yoga T20 plan
 *    time to use them: valid from the day doctor bookings open for them
 *    (or today, whichever is later) for 3 months, never past the plan's end
 *  - no usable plan time right now → nothing is lost: the cards are issued
 *    the next time this runs (next referral reward or next Yoga T20 purchase)
 *  - concurrency-safe: the issued counter is claimed with a conditional
 *    update first, so two purchases finishing together can't double-issue
 *
 * Never throws.
 */

const User = require("../models/User");
const Referral = require("../models/Referral");
const FreeConsultCard = require("../models/FreeConsultCard");
const Notification = require("../models/Notification");
const { consultsForReferrals } = require("../utils/referralCode");
const { activePlans, windowFor, addMonths } = require("./yogaBookingWindow.service");

const PROGRAM = "yogat20";
const VALID_MONTHS = 3;
const MIN_WINDOW_MS = 24 * 60 * 60 * 1000; // a card must be usable for at least a day

/** pure: the window a new referral card gets, or null if there's no usable plan time */
const referralCardWindow = (bookingWindow, now = new Date()) => {
  if (!bookingWindow) return null;
  const from = new Date(Math.max(now.getTime(), new Date(bookingWindow.opensAt).getTime()));
  let until = addMonths(from, VALID_MONTHS);
  const closes = new Date(bookingWindow.closesAt);
  if (until > closes) until = closes;
  if (until.getTime() - from.getTime() < MIN_WINDOW_MS) return null;
  return { validFrom: from, validUntil: until };
};

/** issue any referral consultations the user has earned but not received yet */
const issueReferralConsults = async (userId, now = new Date()) => {
  try {
    const user = await User.findById(userId).select("referralConsultsIssued trashedAt deletedAt").lean();
    if (!user || user.trashedAt || user.deletedAt) return 0;

    const successful = await Referral.countDocuments({ referrer: userId, status: "applied" });
    const earned = consultsForReferrals(successful);
    const issued = Number(user.referralConsultsIssued) || 0;
    const toIssue = earned - issued;
    if (toIssue <= 0) return 0;

    const plans = await activePlans(userId, now);
    const win = referralCardWindow(windowFor(plans), now);
    if (!win) return 0; // no Yoga T20 plan time to use them yet — issued later

    // 🔒 claim first: only one caller moves the counter from `issued` to `earned`
    const claim = await User.updateOne(
      { _id: userId, referralConsultsIssued: issued },
      { $set: { referralConsultsIssued: earned } }
    );
    if (claim.modifiedCount !== 1) return 0;

    try {
      const last = await FreeConsultCard.findOne({ user: userId, programId: PROGRAM }).sort({ cardIndex: -1 }).select("cardIndex").lean();
      const start = (last?.cardIndex || 0) + 1;
      const subscriptionId = plans[plans.length - 1]._id; // latest active plan
      const cards = Array.from({ length: toIssue }, (_, i) => ({
        user: userId,
        programId: PROGRAM,
        subscription: subscriptionId,
        cardIndex: start + i,
        validFrom: win.validFrom,
        validUntil: win.validUntil,
        status: "available",
        appointment: null,
        source: "referral",
      }));
      await FreeConsultCard.insertMany(cards);
    } catch (err) {
      // give the claim back so the next run can issue them
      await User.updateOne({ _id: userId, referralConsultsIssued: earned }, { $set: { referralConsultsIssued: issued } });
      throw err;
    }

    try {
      await Notification.create({
        userId,
        userType: "customer",
        type: "general",
        title: toIssue === 1 ? "Free Consultation Earned 🎁" : `${toIssue} Free Consultations Earned 🎁`,
        body: `Thanks for referring your friends! You've earned ${toIssue === 1 ? "a free doctor consultation" : `${toIssue} free doctor consultations`}. Book from your dashboard.`,
        metadata: { programId: PROGRAM, link: `/programs/${PROGRAM}/dashboard` },
      });
    } catch {
      /* best-effort */
    }
    return toIssue;
  } catch (err) {
    console.error("[REFERRAL CONSULTS ERROR]:", err.message);
    return 0;
  }
};

module.exports = { issueReferralConsults, referralCardWindow, VALID_MONTHS };
