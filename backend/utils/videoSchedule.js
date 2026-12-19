/**
 * ============================================================
 * DAILY VIDEO SCHEDULE — "videos go live at 4 AM in the user's own time"
 * ============================================================
 * Every video has a publish TIME (HH:MM, default 04:00) and an optional
 * publish DATE (YYYY-MM-DD). Both are read in EACH USER's own timezone.
 *
 *   • no date  → regular queue video. It becomes available to a user at
 *                the first publish time that comes after it was uploaded
 *                (so by default: the next 4 AM in their zone).
 *   • with date → special video for that date. It goes live for each user
 *                at that date + time in their zone and stays the day's video
 *                for 24 hours (it replaces the queue video while live).
 *
 * A user's video DAY runs 04:00 → 04:00 in their zone: one queue video per
 * day; after finishing it, the next one unlocks at the next 4 AM.
 *
 * Older videos keep working: `publishAt` (a fixed UTC instant, 24h special)
 * and `scheduledDate` (a UTC calendar-day special) are still honoured.
 * ============================================================
 */

const { buildZonedSlotDate, getZonedDateStr, DEFAULT_TIMEZONE } = require("./timezone");

const DAY_START_TIME = "04:00";
const DAY_MS = 24 * 60 * 60 * 1000;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const isValidTime = (v) => typeof v === "string" && TIME_RE.test(v);
const isValidDate = (v) => {
  if (typeof v !== "string" || !DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; // rejects 2026-02-31
};

const addDaysStr = (dateStr, n) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// instant of `hhmm` on `dateStr` in `tz`
const at = (dateStr, hhmm, tz) => buildZonedSlotDate(dateStr, hhmm, tz || DEFAULT_TIMEZONE);

// 🌅 start of the user's current video day (the latest 04:00 local ≤ now)
const currentDayStart = (now, tz) => {
  const today = getZonedDateStr(now, tz || DEFAULT_TIMEZONE);
  const todayStart = at(today, DAY_START_TIME, tz);
  return todayStart <= now ? todayStart : at(addDaysStr(today, -1), DAY_START_TIME, tz);
};

// first `hhmm` (local) at or after `instant`
const firstAtOrAfter = (instant, hhmm, tz) => {
  const day = getZonedDateStr(instant, tz || DEFAULT_TIMEZONE);
  const sameDay = at(day, hhmm, tz);
  return sameDay >= instant ? sameDay : at(addDaysStr(day, 1), hhmm, tz);
};

const timeOf = (video) => (isValidTime(video?.publishTime) ? video.publishTime : DAY_START_TIME);

// ⏳ when a QUEUE video (no date) becomes available to this user
const queueAvailableAt = (video, tz) => firstAtOrAfter(new Date(video.createdAt || 0), timeOf(video), tz);

// ⭐ when a dated SPECIAL goes live for this user (null if not a dated special)
const specialLiveAt = (video, tz) => (isValidDate(video?.publishDate) ? at(video.publishDate, timeOf(video), tz) : null);

const isSpecial = (video) => !!(video?.publishDate || video?.publishAt || video?.scheduledDate);

// legacy specials: [start, end) windows
const legacyWindow = (video) => {
  if (video?.publishAt) {
    const s = new Date(video.publishAt);
    return [s, new Date(s.getTime() + DAY_MS)];
  }
  if (video?.scheduledDate) {
    const d = new Date(video.scheduledDate);
    const s = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    return [s, new Date(s.getTime() + DAY_MS)];
  }
  return null;
};

// live window of any special for this user, or null
const specialWindow = (video, tz) => {
  const live = specialLiveAt(video, tz);
  if (live) return [live, new Date(live.getTime() + DAY_MS)];
  return legacyWindow(video);
};

/**
 * Can this user watch / complete this video right now?
 *  • special → only while it's live
 *  • queue   → once it has become available
 */
const isVideoAvailableNow = (video, tz, now = new Date()) => {
  if (!video || video.isActive === false) return false;
  if (isSpecial(video)) {
    const w = specialWindow(video, tz);
    return !!w && w[0] <= now && now < w[1];
  }
  return queueAvailableAt(video, tz) <= now;
};

module.exports = {
  DAY_START_TIME,
  isValidTime,
  isValidDate,
  addDaysStr,
  currentDayStart,
  firstAtOrAfter,
  queueAvailableAt,
  specialLiveAt,
  specialWindow,
  isSpecial,
  isVideoAvailableNow,
};
