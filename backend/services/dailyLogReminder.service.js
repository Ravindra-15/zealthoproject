/**
 * DAILY LOG REMINDER (client, 29 Dec) — "After 8 PM until the next day, if the
 * user hasn't logged their progress, show a popup they can't close until it's
 * filled."
 *
 * Which day the popup asks for, in the USER's own timezone:
 *   from 20:00 → today        (the evening reminder)
 *   before 20:00 → yesterday  (the reminder carries on until the day is filled)
 * Only for members with a PAID plan running now (trial users can't log), only
 * when the program has active trackers, never for a day before the plan
 * started, and never once that day has any log.
 *
 * Days are stored the same way as today's logs: the calendar date at UTC
 * midnight (logDate = Date("YYYY-MM-DDT00:00:00Z")).
 */

const HabitConfig = require("../models/HabitConfig");
const UserHabitProgress = require("../models/UserHabitProgress");
const ProgramSubscription = require("../models/ProgramSubscription");
const User = require("../models/User");
const { getZonedDateStr, getZonedHHMM, isValidTimezone, DEFAULT_TIMEZONE } = require("../utils/timezone");

const REMINDER_HOUR = 20; // 8 PM, user's time
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const keyToDate = (key) => new Date(`${key}T00:00:00.000Z`);
const shiftKey = (key, days) => new Date(keyToDate(key).getTime() + days * DAY_MS).toISOString().slice(0, 10);
const tzOf = (tz) => (tz && isValidTimezone(tz) ? tz : DEFAULT_TIMEZONE);

/** pure: { today, yesterday, target, evening } as YYYY-MM-DD in the user's zone */
const reminderDay = (now = new Date(), timezone = DEFAULT_TIMEZONE) => {
  const tz = tzOf(timezone);
  const today = getZonedDateStr(now, tz);
  const hour = Number(getZonedHHMM(now, tz).slice(0, 2));
  const yesterday = shiftKey(today, -1);
  const evening = hour >= REMINDER_HOUR;
  return { today, yesterday, target: evening ? today : yesterday, evening };
};

/** pure: may a log be saved for this date key? only the user's today or yesterday */
const isLoggableDay = (dateKey, now = new Date(), timezone = DEFAULT_TIMEZONE) => {
  if (typeof dateKey !== "string" || !DATE_KEY_RE.test(dateKey) || Number.isNaN(keyToDate(dateKey).getTime())) return false;
  const { today, yesterday } = reminderDay(now, timezone);
  return dateKey === today || dateKey === yesterday;
};

// the member's paid plan running now (trial doesn't count)
const runningPaidPlan = (userId, programId, now) =>
  ProgramSubscription.findOne({
    programId,
    isTrial: { $ne: true },
    status: "active",
    paymentStatus: { $ne: "failed" },
    startDate: { $lte: now },
    endDate: { $gt: now },
    $or: [{ customer: userId }, { doctor: userId }],
  })
    .sort({ startDate: 1 })
    .select("startDate endDate")
    .lean();

// the earliest start of back-to-back paid plans counts as "plan started"
const planStartKey = async (userId, programId, plan, tz) => {
  const first = await ProgramSubscription.findOne({
    programId,
    isTrial: { $ne: true },
    status: "active",
    paymentStatus: { $ne: "failed" },
    endDate: { $gt: plan.startDate },
    startDate: { $lte: plan.startDate },
    $or: [{ customer: userId }, { doctor: userId }],
  })
    .sort({ startDate: 1 })
    .select("startDate")
    .lean();
  return getZonedDateStr(new Date((first || plan).startDate), tz);
};

/** is a log missing? → { required, date, evening, habits } */
const getPendingLog = async (userId, programId, now = new Date()) => {
  const user = await User.findById(userId).select("timezone").lean();
  const tz = tzOf(user?.timezone);
  const day = reminderDay(now, tz);

  const plan = await runningPaidPlan(userId, programId, now);
  if (!plan) return { required: false, reason: "no_paid_plan" };

  const startKey = await planStartKey(userId, programId, plan, tz);
  if (day.target < startKey) return { required: false, reason: "before_plan" };

  const habits = await HabitConfig.find({ programId, isActive: true })
    .sort({ displayOrder: 1, createdAt: 1 })
    .select("trackerName unit iconUrl colorHex minThreshold maxThreshold averageGoal")
    .lean();
  if (!habits.length) return { required: false, reason: "no_trackers" };

  const logged = await UserHabitProgress.exists({ user: userId, programId, logDate: keyToDate(day.target) });
  if (logged) return { required: false, reason: "already_logged", date: day.target };

  return { required: true, date: day.target, evening: day.evening, timezone: tz, habits };
};

/**
 * save every tracker for one day (today or yesterday only) → { saved } or { error }
 * values: [{ habitId, value }] — must cover every active tracker of the program
 */
const saveDay = async (userId, programId, dateKey, values, now = new Date()) => {
  const user = await User.findById(userId).select("timezone").lean();
  const tz = tzOf(user?.timezone);
  if (!isLoggableDay(dateKey, now, tz)) {
    return { error: { status: 400, message: "You can only log today or yesterday." } };
  }

  const plan = await runningPaidPlan(userId, programId, now);
  if (!plan) {
    return { error: { status: 403, code: "TRIAL_LOCKED", message: "Progress tracking is available once you purchase a plan." } };
  }
  if (dateKey < (await planStartKey(userId, programId, plan, tz))) {
    return { error: { status: 400, message: "That day is before your plan started." } };
  }

  if (!Array.isArray(values) || !values.length || values.length > 50) {
    return { error: { status: 400, message: "Please fill in every tracker." } };
  }
  const habits = await HabitConfig.find({ programId, isActive: true }).select("_id").lean();
  const activeIds = new Set(habits.map((h) => String(h._id)));
  const clean = new Map();
  for (const item of values) {
    const id = typeof item?.habitId === "string" ? item.habitId : "";
    const v = Number(item?.value);
    if (!activeIds.has(id)) return { error: { status: 400, message: "One of the trackers isn't available any more. Please refresh." } };
    if (item?.value === null || item?.value === "" || !Number.isFinite(v) || v < 0 || v > 1e7) {
      return { error: { status: 400, message: "Please enter a valid number for every tracker." } };
    }
    clean.set(id, v);
  }
  if (clean.size !== activeIds.size) return { error: { status: 400, message: "Please fill in every tracker." } };

  const logDate = keyToDate(dateKey);
  await UserHabitProgress.bulkWrite(
    [...clean.entries()].map(([habit, value]) => ({
      updateOne: {
        filter: { user: userId, habit, logDate },
        update: { $set: { value, programId } },
        upsert: true,
      },
    })),
    { ordered: false }
  );
  return { saved: clean.size, date: dateKey };
};

module.exports = { REMINDER_HOUR, reminderDay, isLoggableDay, getPendingLog, saveDay };
