/**
 * ============================================================
 * FREE TRIAL NOTIFICATIONS (YogaT20) — run by the 15-min reminder cron
 * ============================================================
 * While a trial runs:
 *   • every day (from day 2): ONE in-app nudge to take a plan, different
 *     text each day — in-app only, opens the plans page when tapped
 *   • key days, on in-app + email + WhatsApp (email/WhatsApp carry the
 *     plans-page link; in-app just redirects):
 *       - 3 days after the trial started
 *       - day 7, when the trial is 14+ days long
 *       - 1 day before the trial ends
 * After a trial ends without a purchase (once, all channels):
 *   "trial ended — if you liked it, buy a plan; next free trial from <date>"
 * When the user can take a trial again (once, all channels, only if they
 *   still have no plan and trials are switched on).
 *
 * Safety:
 *   • every message is claimed in the DB first ($addToSet / day key), so
 *     overlapping cron runs never send twice
 *   • messages go out only 09:00–21:00 in the user's own timezone
 *   • a late key notice never sends a pile-up — only the latest one due
 *   • ended / available-again only look back 2 days (no blast of old data)
 *   • users in Trash / deleted get nothing
 * Never throws.
 * ============================================================
 */

const ProgramSubscription = require("../models/ProgramSubscription");
const FreeTrialRequest = require("../models/FreeTrialRequest");
const User = require("../models/User");
const Notification = require("../models/Notification");
const { sendTrialMessageEmail } = require("./email.service");
const { sendWhatsApp } = require("./whatsapp.service");
const { getTrialSettings, addMonths } = require("./trialSettings.service");
const { customerWhatsAppTo } = require("../utils/whatsappRecipient");
const { getZonedHHMM, getZonedDateStr, DEFAULT_TIMEZONE } = require("../utils/timezone");

const PROGRAM_ID = "yogat20";
const DAY_MS = 24 * 60 * 60 * 1000;
const LOOKBACK_MS = 2 * DAY_MS;
const QUIET_START = 9; // send from 09:00 …
const QUIET_END = 21; // … until 21:00, user's local time
const PLANS_PATH = `/programs/${PROGRAM_ID}/tenure`;

const siteUrl = () =>
  String(process.env.YOGAT20_SITE_URL || "https://yogat20.vercel.app").replace(/\/+$/, "");
const plansUrl = () => `${siteUrl()}${PLANS_PATH}`;

const DAILY_NUDGES = [
  "Loving your trial? Pick a plan to keep your daily yoga going without a break.",
  "A plan unlocks the full video library, progress tracking and free doctor consultations.",
  "Keep your momentum — choose a plan before your trial ends.",
  "Plan members get free consultations with our doctors. Pick yours today.",
  "With a plan you can track your weekly and monthly progress and see how far you've come.",
  "It takes under a minute to choose a YogaT20 plan. Your routine stays exactly as it is.",
  "A plan gives you a new video every day for your yoga type, all year round.",
];

const isRemoved = (u) => !u || !!(u.trashedAt || u.deletedAt);
const firstName = (u) => String(u?.fullName || u?.nickName || "there").trim().split(/\s+/)[0];
const fmtDate = (d, tz) =>
  new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: tz || DEFAULT_TIMEZONE });

const inSendingHours = (now, tz) => {
  const hh = Number(getZonedHHMM(now, tz || DEFAULT_TIMEZONE).slice(0, 2));
  return hh >= QUIET_START && hh < QUIET_END;
};

// 🔒 claim a one-off notice for this trial — true only for the first caller
const claimNotice = async (subId, key) => {
  const r = await ProgramSubscription.updateOne(
    { _id: subId, trialNotices: { $ne: key } },
    { $addToSet: { trialNotices: key } }
  );
  return r.modifiedCount === 1;
};

const userHasPaidPlan = (userId) =>
  ProgramSubscription.exists({
    customer: userId,
    programId: PROGRAM_ID,
    isTrial: { $ne: true },
    status: "active",
    endDate: { $gt: new Date() },
  });

// 📨 in-app (+ email + WhatsApp when `allChannels`)
const deliver = async (user, { type, title, body, emailSubject, emailHeading, emailLines, waText, allChannels }) => {
  const out = {};
  try {
    await Notification.create({
      userId: user._id,
      userType: "customer",
      type,
      title,
      body,
      // in-app: redirect only. whatsappAlreadySent → the Notification model's
      // WhatsApp mirror skips it: key-day messages send their own WhatsApp
      // (with the plans link) below, and daily nudges stay in-app only.
      metadata: { programId: PROGRAM_ID, link: PLANS_PATH, whatsappAlreadySent: true },
    });
    out.inApp = "sent";
  } catch (err) {
    out.inApp = "failed";
    console.log("TRIAL NOTIFY (in-app) ERROR:", err.message);
  }
  if (allChannels) {
    out.email = user.email
      ? (await sendTrialMessageEmail({
          to: user.email,
          recipientName: user.fullName || user.nickName,
          subject: emailSubject,
          heading: emailHeading,
          lines: emailLines,
          ctaUrl: plansUrl(),
          ctaLabel: "View Plans",
        }))
        ? "sent"
        : "failed"
      : "skipped";
    out.whatsapp = (await sendWhatsApp({ to: customerWhatsAppTo(user), event: "trial_notice", body: waText })).status;
  }
  return out;
};

const USER_FIELDS = "fullName nickName email phone countryCode whatsapp whatsappNumber timezone trashedAt deletedAt";

// ============================================
// ⏳ RUNNING TRIAL — key days + daily nudge
// ============================================
const handleRunningTrial = async (sub, user, now) => {
  const tz = user.timezone || DEFAULT_TIMEZONE;
  if (!inSendingHours(now, tz)) return null;

  const start = new Date(sub.startDate).getTime();
  const end = new Date(sub.endDate).getTime();
  const lengthDays = Math.max(1, Math.round((end - start) / DAY_MS));
  const lastDayAt = end - DAY_MS;
  const todayKey = getZonedDateStr(now, tz);

  // key moments, in order; a moment that would land on/after the last-day
  // notice is dropped so the user never gets two "ending" messages together
  const moments = [
    { key: "day3", at: start + 3 * DAY_MS },
    ...(lengthDays >= 14 ? [{ key: "day7", at: start + 7 * DAY_MS }] : []),
  ].filter((m) => m.at < lastDayAt);
  moments.push({ key: "last_day", at: lastDayAt });

  const done = new Set(sub.trialNotices || []);
  const due = moments.filter((m) => now.getTime() >= m.at && !done.has(m.key));

  if (due.length) {
    const latest = due[due.length - 1];
    // older missed ones are marked as done silently — no pile-up
    for (const m of due.slice(0, -1)) await claimNotice(sub._id, m.key);
    if (!(await claimNotice(sub._id, latest.key))) return null;
    await ProgramSubscription.updateOne({ _id: sub._id }, { $set: { lastTrialNudgeOn: todayKey } });

    const daysLeft = Math.max(1, Math.ceil((end - now.getTime()) / DAY_MS));
    const ending = latest.key === "last_day";
    const title = ending ? "Your Free Trial Ends Tomorrow" : "How's Your Free Trial Going?";
    const body = ending
      ? "Your free YogaT20 trial ends tomorrow. Purchase a plan to keep your daily videos and unlock every feature."
      : `You have ${daysLeft} day${daysLeft === 1 ? "" : "s"} of your free trial left. Purchase a plan to unlock the full program.`;
    return deliver(user, {
      type: ending ? "plan_expiring" : "program_update",
      title,
      body,
      emailSubject: ending ? "Your free YogaT20 trial ends tomorrow" : `Your free YogaT20 trial — ${daysLeft} days left`,
      emailHeading: title,
      emailLines: [
        body,
        "A plan gives you the full video library, progress tracking and free doctor consultations.",
      ],
      waText: `Hi ${firstName(user)}, ${ending ? "your free YogaT20 trial ends tomorrow" : `you have ${daysLeft} day${daysLeft === 1 ? "" : "s"} left in your free YogaT20 trial`}. Purchase a plan to keep going: ${plansUrl()}`,
      allChannels: true,
    });
  }

  // 📅 daily in-app nudge (from day 2), once per local day
  const dayNumber = Math.floor((now.getTime() - start) / DAY_MS) + 1;
  if (dayNumber < 2) return null;
  const claimed = await ProgramSubscription.updateOne(
    { _id: sub._id, lastTrialNudgeOn: { $ne: todayKey } },
    { $set: { lastTrialNudgeOn: todayKey } }
  );
  if (claimed.modifiedCount !== 1) return null;
  return deliver(user, {
    type: "program_update",
    title: "Make Your Trial Count",
    body: DAILY_NUDGES[(dayNumber - 2) % DAILY_NUDGES.length],
    allChannels: false,
  });
};

// ============================================
// 🏁 TRIAL ENDED (no purchase) — once
// ============================================
const handleEndedTrial = async (sub, user, settings, now) => {
  const tz = user.timezone || DEFAULT_TIMEZONE;
  if (!inSendingHours(now, tz)) return null;
  if (await userHasPaidPlan(user._id)) {
    await claimNotice(sub._id, "ended"); // bought elsewhere — nothing to say
    return null;
  }
  if (!(await claimNotice(sub._id, "ended"))) return null;

  const next = settings.cooldownMonths > 0 ? addMonths(sub.startDate, settings.cooldownMonths) : null;
  const nextText = next ? `Your next free trial will be available from ${fmtDate(next, tz)}.` : "You can request another free trial anytime.";
  return deliver(user, {
    type: "program_update",
    title: "Your Free Trial Has Ended",
    body: `Your free YogaT20 trial has ended. If you liked the program, please purchase a plan to continue. ${nextText}`,
    emailSubject: "Your free YogaT20 trial has ended",
    emailHeading: "Your Free Trial Has Ended",
    emailLines: ["Your free YogaT20 trial has ended — we hope you enjoyed it!", "If you liked the program, please purchase a plan to continue your routine.", nextText],
    waText: `Hi ${firstName(user)}, your free YogaT20 trial has ended. If you liked the program, please purchase a plan: ${plansUrl()} ${nextText}`,
    allChannels: true,
  });
};

// ============================================
// 🔁 FREE TRIAL AVAILABLE AGAIN — once
// ============================================
const handleEligibleAgain = async (sub, user, settings, now) => {
  const tz = user.timezone || DEFAULT_TIMEZONE;
  if (!inSendingHours(now, tz)) return null;
  // only for the user's latest trial, with no plan / newer request since
  const [newer, paid, pending] = await Promise.all([
    ProgramSubscription.exists({ customer: user._id, programId: PROGRAM_ID, isTrial: true, startDate: { $gt: sub.startDate } }),
    userHasPaidPlan(user._id),
    FreeTrialRequest.exists({ user: user._id, programId: PROGRAM_ID, status: "pending" }),
  ]);
  if (newer || paid || pending || !settings.enabled) {
    await claimNotice(sub._id, "eligible_again");
    return null;
  }
  if (!(await claimNotice(sub._id, "eligible_again"))) return null;
  return deliver(user, {
    type: "program_update",
    title: "Your Free Trial Is Available Again",
    body: "Good news — you can take another free YogaT20 trial now. If you liked the program, you can also purchase a plan anytime.",
    emailSubject: "You can take another free YogaT20 trial",
    emailHeading: "Your Free Trial Is Available Again",
    emailLines: ["Good news — you can take another free YogaT20 trial now.", "If you liked the program, you can also purchase a plan anytime."],
    waText: `Hi ${firstName(user)}, you can take another free YogaT20 trial now — or purchase a plan anytime: ${plansUrl()}`,
    allChannels: true,
  });
};

// ============================================
// ⏰ ENTRY — called by the reminder cron
// ============================================
const sendTrialNotifications = async (now = new Date()) => {
  const stats = { running: 0, ended: 0, eligible: 0 };
  let settings;
  try {
    settings = await getTrialSettings(PROGRAM_ID);
  } catch {
    return stats;
  }

  const forEachTrial = async (query, handler, counterKey) => {
    let subs = [];
    try {
      subs = await ProgramSubscription.find(query).lean();
    } catch (err) {
      console.error("[TRIAL NOTIFY QUERY ERROR]:", err.message);
      return;
    }
    for (const sub of subs) {
      try {
        const user = await User.findById(sub.customer).select(USER_FIELDS).lean();
        if (isRemoved(user)) continue;
        const r = await handler(sub, user, settings, now);
        if (r) stats[counterKey] += 1;
      } catch (err) {
        console.error(`[TRIAL NOTIFY ERROR] ${sub._id}:`, err.message);
      }
    }
  };

  // ⏳ running trials
  await forEachTrial(
    { purchasedByRole: "customer", programId: PROGRAM_ID, isTrial: true, status: "active", startDate: { $lte: now }, endDate: { $gt: now } },
    (sub, user) => handleRunningTrial(sub, user, now),
    "running"
  );

  // 🏁 ended in the last 2 days, not because a plan was bought
  await forEachTrial(
    {
      purchasedByRole: "customer",
      programId: PROGRAM_ID,
      isTrial: true,
      trialEndedByPurchaseAt: null,
      endDate: { $lte: now, $gt: new Date(now.getTime() - LOOKBACK_MS) },
      trialNotices: { $ne: "ended" },
    },
    handleEndedTrial,
    "ended"
  );

  // 🔁 trial allowed again (start + gap reached in the last 2 days)
  if (settings.cooldownMonths > 0) {
    const cutoff = addMonths(now, -settings.cooldownMonths);
    await forEachTrial(
      {
        purchasedByRole: "customer",
        programId: PROGRAM_ID,
        isTrial: true,
        startDate: { $lte: cutoff, $gt: new Date(cutoff.getTime() - LOOKBACK_MS) },
        trialNotices: { $ne: "eligible_again" },
      },
      handleEligibleAgain,
      "eligible"
    );
  }

  return stats;
};

module.exports = { sendTrialNotifications, DAILY_NUDGES, PLANS_PATH };
