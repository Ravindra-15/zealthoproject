/**
 * Free-trial settings (YogaT20) — enabled / durationDays / cooldownMonths.
 * Defaults apply until the super admin saves something. Cached for 30s so
 * the 15-min cron and the status endpoint don't hit the DB every call;
 * a save clears the cache straight away.
 */
const TrialSetting = require("../models/TrialSetting");

const DEFAULTS = Object.freeze({ enabled: true, durationDays: 14, cooldownMonths: 6 });
const CACHE_MS = 30 * 1000;
const cache = new Map(); // programId → { at, value }

const pick = (doc) => ({
  enabled: doc?.enabled ?? DEFAULTS.enabled,
  durationDays: doc?.durationDays ?? DEFAULTS.durationDays,
  cooldownMonths: doc?.cooldownMonths ?? DEFAULTS.cooldownMonths,
  updatedAt: doc?.updatedAt || null,
});

const getTrialSettings = async (programId = "yogat20") => {
  const hit = cache.get(programId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  let value;
  try {
    value = pick(await TrialSetting.findOne({ programId }).lean());
  } catch (err) {
    console.error("[TRIAL SETTINGS READ ERROR]:", err.message);
    value = pick(null); // never break trials over a settings read
  }
  cache.set(programId, { at: Date.now(), value });
  return value;
};

// returns { settings } or { error: message }
const updateTrialSettings = async (programId, input = {}, adminId = null) => {
  const set = {};
  if (input.enabled !== undefined) {
    if (typeof input.enabled !== "boolean") return { error: "enabled must be true or false" };
    set.enabled = input.enabled;
  }
  if (input.durationDays !== undefined) {
    const n = Number(input.durationDays);
    if (!Number.isInteger(n) || n < 1 || n > 90) return { error: "Trial length must be a whole number of days between 1 and 90" };
    set.durationDays = n;
  }
  if (input.cooldownMonths !== undefined) {
    const n = Number(input.cooldownMonths);
    if (!Number.isInteger(n) || n < 0 || n > 36) return { error: "Gap between trials must be 0–36 months" };
    set.cooldownMonths = n;
  }
  if (!Object.keys(set).length) return { error: "Nothing to update" };
  set.updatedBy = adminId;

  const doc = await TrialSetting.findOneAndUpdate(
    { programId },
    { $set: set, $setOnInsert: { programId } },
    { upsert: true, returnDocument: "after", runValidators: true }
  ).lean();
  cache.delete(programId);
  return { settings: pick(doc) };
};

const addMonths = (date, months) => {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months);
  if (d.getUTCDate() < day) d.setUTCDate(0); // 31 Jan + 1 month → 28/29 Feb, not 3 Mar
  return d;
};

module.exports = { getTrialSettings, updateTrialSettings, addMonths, TRIAL_DEFAULTS: DEFAULTS };
