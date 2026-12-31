/**
 * YOGA T20 — when a member can book a doctor, and which free consultation
 * a booking uses.
 *
 *  - Only members with a paid Yoga T20 plan (not a free trial) can book.
 *  - Appointments open 1 month after the plan starts and must be on or
 *    before the plan's end date (a renewal that follows on extends the end).
 *  - Free consultations (cards): every card is usable from 1 month after
 *    the plan starts; card N expires 3N months + 10 days after the start,
 *    and the last one never outlives the plan.
 *  - A booking uses the earliest-expiring card that's still valid for the
 *    appointment date ("card 1 if it's still valid, otherwise the next").
 */

const ProgramSubscription = require("../models/ProgramSubscription");
const FreeConsultCard = require("../models/FreeConsultCard");

const PROGRAM = "yogat20";
const GRACE_DAYS = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

// calendar months, clamped to the month's last day (31 Jan + 1 → 28/29 Feb)
const addMonths = (date, n) => {
  const d = new Date(date);
  const day = d.getUTCDate();
  const out = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
  const last = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(day, last));
  return out;
};

// card windows for a new Yoga T20 plan
const yogaCardWindows = ({ startDate, endDate, count }) => {
  const start = new Date(startDate);
  const end = new Date(endDate);
  const validFrom = addMonths(start, 1);
  const out = [];
  for (let i = 1; i <= count; i++) {
    let validUntil = new Date(addMonths(start, 3 * i).getTime() + GRACE_DAYS * DAY_MS);
    if (validUntil > end) validUntil = new Date(end); // last one within the subscription
    if (validUntil <= validFrom) continue;
    out.push({ cardIndex: i, validFrom, validUntil });
  }
  return out;
};

// the member's current paid plan(s): start of the first, end of the last
const activePlans = async (userId, now = new Date()) =>
  ProgramSubscription.find({
    customer: userId,
    programId: PROGRAM,
    status: "active",
    isTrial: { $ne: true },
    paymentStatus: { $ne: "failed" },
    endDate: { $gt: now },
  })
    .select("startDate endDate planName")
    .sort({ startDate: 1 })
    .lean();

const windowFor = (plans) => {
  if (!plans.length) return null;
  const opensAt = addMonths(plans[0].startDate, 1);
  const closesAt = new Date(Math.max(...plans.map((p) => new Date(p.endDate).getTime())));
  return { opensAt, closesAt, planStart: plans[0].startDate };
};

const fmt = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** null when the slot is fine, otherwise { status, message } */
const checkYogaSlot = async (userId, slotStart, slotEnd = slotStart) => {
  const plans = await activePlans(userId);
  const w = windowFor(plans);
  if (!w) return { status: 403, message: "Booking a doctor needs an active Yoga T20 plan." };
  if (slotStart < w.opensAt) {
    return { status: 400, message: `Doctor appointments open one month after your plan starts. Please pick a date from ${fmt(w.opensAt)}.` };
  }
  if (slotEnd > w.closesAt) {
    return { status: 400, message: `Please pick a date before your plan ends on ${fmt(w.closesAt)}.` };
  }
  return null;
};

// ⏩ Booking ahead (client, 29 Dec): before consultations open (opensAt), a
// member may book ONLY their first consultation in advance, for a date inside
// the window. One booking at a time: if it's cancelled they may book again.
// Once the window is open the usual rules apply (no extra limit).
const ADVANCE_ACTIVE_STATUSES = ["pending", "confirmed"];

/** pure: is another advance booking blocked? */
const advanceLimitReached = ({ opensAt, now = new Date(), upcomingCount = 0 }) =>
  !!opensAt && new Date(now) < new Date(opensAt) && Number(upcomingCount) >= 1;

/** null when a NEW booking is allowed, otherwise { status, message } (not used for reschedules) */
const checkYogaAdvanceLimit = async (userId, now = new Date()) => {
  const w = windowFor(await activePlans(userId, now));
  if (!w || now >= w.opensAt) return null;
  const Appointment = require("../models/Appointment");
  const upcomingCount = await Appointment.countDocuments({
    user: userId,
    platform: PROGRAM,
    status: { $in: ADVANCE_ACTIVE_STATUSES },
    scheduledAt: { $gte: now },
  });
  if (!advanceLimitReached({ opensAt: w.opensAt, now, upcomingCount })) return null;
  return {
    status: 400,
    message: `You can book only your first consultation in advance. You can book more from ${fmt(w.opensAt)}.`,
  };
};

// card filter: still valid for this appointment date
const cardForSlotQuery = (userId, slotStart, now = new Date()) => ({
  user: userId,
  programId: PROGRAM,
  status: "available",
  validFrom: { $lte: slotStart },
  validUntil: { $gt: slotStart > now ? slotStart : now },
});

/** what the app shows: plan window + free consultations */
const bookingWindow = async (userId, now = new Date()) => {
  const plans = await activePlans(userId, now);
  const w = windowFor(plans);
  const cards = await FreeConsultCard.find({ user: userId, programId: PROGRAM })
    .sort({ cardIndex: 1, createdAt: 1 })
    .select("cardIndex status validFrom validUntil subscription")
    .lean();
  const usable = cards.filter((c) => c.status === "available" && new Date(c.validUntil) > now);
  const next = [...usable].sort((a, b) => new Date(a.validUntil) - new Date(b.validUntil))[0] || null;
  // 🆓 on a free trial (and no paid plan) → the app hides Book Doctor /
  // My Appointments and shows "available once you purchase a plan"
  const onTrial = !w && !!(await ProgramSubscription.exists({
    customer: userId,
    programId: PROGRAM,
    isTrial: true,
    status: "active",
    startDate: { $lte: now },
    endDate: { $gt: now },
  }));
  return {
    hasPlan: !!w,
    onTrial,
    opensAt: w?.opensAt || null,
    closesAt: w?.closesAt || null,
    planStart: w?.planStart || null,
    freeConsults: {
      total: cards.length,
      remaining: usable.length,
      next: next ? { cardIndex: next.cardIndex, validFrom: next.validFrom, validUntil: next.validUntil } : null,
      cards: cards.map((c) => ({
        cardIndex: c.cardIndex,
        status: c.status === "available" && new Date(c.validUntil) <= now ? "expired" : c.status,
        validFrom: c.validFrom,
        validUntil: c.validUntil,
      })),
    },
  };
};

module.exports = {
  PROGRAM,
  addMonths,
  yogaCardWindows,
  activePlans,
  windowFor,
  checkYogaSlot,
  advanceLimitReached,
  checkYogaAdvanceLimit,
  cardForSlotQuery,
  bookingWindow,
};
