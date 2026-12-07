/**
 * PLAN COMPARISON TABLE (Yoga T20 pricing) — read / save
 *
 *  getPublicTable(programId) → { rows } for the website (cached 1 minute)
 *  getAdminTable(programId)  → { table, plans, websitePlanIds, defaults }
 *  saveTable(programId, input, admin) → checked + version-guarded save
 *
 * Rows: { key, label, crossed: [planId] } — a plan not in `crossed` gets ✓.
 */

const mongoose = require("mongoose");
const ComparisonTable = require("../models/ComparisonTable");
const ProgramPlan = require("../models/ProgramPlan");

const SUPPORTED = ["yogat20"];
const MAX_ROWS = 40;
const LABEL_MAX = 80;
const WEBSITE_PLAN_COUNT = 2; // the Yoga T20 pricing section shows the first 2 landing plans
const KEY_RE = /^[a-z0-9_]{1,40}$/;
const CACHE_MS = 60 * 1000;

// the points the website showed before this was editable (all ticked)
const DEFAULT_POINTS = [
  "Online Yoga",
  "Pranayama",
  "Meditation techniques",
  "Chair Yoga",
  "Mudras",
  "Strength training",
  "Pillates",
  "Dance yoga",
  "Face yoga",
  "Online massage workshop",
  "Fasting therapy",
  "Healthy diet and nutrition awareness",
  "Free doctor consultation *",
  "Flexible Batch timings",
];
const defaultRows = () => DEFAULT_POINTS.map((label, i) => ({ key: `p${i + 1}`, label, crossed: [] }));

const fail = (message, status = 400) => {
  const err = new Error(message);
  err.status = status;
  throw err;
};
const CONFLICT = "Someone else changed this table a moment ago. Reload to see the latest, then make your change again.";

const assertSupported = (programId) => {
  if (!SUPPORTED.includes(programId)) fail("The comparison table is only available for Yoga T20", 404);
};

const plainRows = (rows) =>
  (Array.isArray(rows) ? rows : []).map((r) => ({ key: r.key, label: r.label, crossed: Array.isArray(r.crossed) ? r.crossed.map(String) : [] }));

// the plans the website shows (same rule as the public plans list)
const websitePlans = (plans) =>
  plans
    .filter((p) => p.isActive && p.isVisibleOnLanding)
    .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0) || new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, WEBSITE_PLAN_COUNT);

// ============================================
// 📖 READ
// ============================================
const cache = new Map(); // programId → { at, promise }

const getPublicTable = async (programId) => {
  assertSupported(programId);
  const hit = cache.get(programId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.promise;
  const promise = ComparisonTable.findOne({ programId })
    .lean()
    .then((doc) => ({ rows: doc ? plainRows(doc.rows) : defaultRows() }));
  cache.set(programId, { at: Date.now(), promise });
  promise.catch(() => {
    if (cache.get(programId)?.promise === promise) cache.delete(programId);
  });
  return promise;
};

const getAdminTable = async (programId) => {
  assertSupported(programId);
  const [doc, plans] = await Promise.all([
    ComparisonTable.findOne({ programId }).lean(),
    ProgramPlan.find({ programId })
      .select("planName pricingType isActive isVisibleOnLanding displayOrder durationMonths createdAt")
      .lean(),
  ]);
  const planIds = new Set(plans.map((p) => String(p._id)));
  const rows = doc ? plainRows(doc.rows) : defaultRows();
  // crosses for plans that were since deleted aren't shown to the admin
  for (const r of rows) r.crossed = r.crossed.filter((id) => planIds.has(id));
  const sortedPlans = [...plans].sort(
    (a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0) || new Date(b.createdAt) - new Date(a.createdAt)
  );
  return {
    table: {
      rows,
      version: doc?.version || 0,
      isOriginal: !doc,
      updatedAt: doc?.updatedAt || null,
      updatedByName: doc?.updatedByName || "",
    },
    plans: sortedPlans.map((p) => ({
      _id: String(p._id),
      planName: p.planName,
      pricingType: p.pricingType,
      isActive: !!p.isActive,
      isVisibleOnLanding: !!p.isVisibleOnLanding,
    })),
    websitePlanIds: websitePlans(plans).map((p) => String(p._id)),
    defaults: defaultRows(),
    limits: { maxRows: MAX_ROWS, labelMax: LABEL_MAX },
  };
};

// ============================================
// ✅ CHECK + 💾 SAVE
// ============================================
const cleanRows = async (programId, input) => {
  if (!Array.isArray(input)) fail("The table rows are missing");
  if (input.length === 0) fail("Add at least one point to the table");
  if (input.length > MAX_ROWS) fail(`Up to ${MAX_ROWS} points`);

  const plans = await ProgramPlan.find({ programId }).select("_id").lean();
  const planIds = new Set(plans.map((p) => String(p._id)));

  const seenKeys = new Set();
  const seenLabels = new Map();
  return input.map((r, i) => {
    const n = i + 1;
    const key = typeof r?.key === "string" ? r.key.trim() : "";
    if (!KEY_RE.test(key)) fail(`Point ${n}: reload the page and try again`);
    if (seenKeys.has(key)) fail("Two points have the same id — reload the page and try again");
    seenKeys.add(key);

    if (r.label !== undefined && typeof r.label !== "string") fail(`Point ${n}: the name must be text`);
    const label = String(r.label || "").replace(/\s+/g, " ").trim();
    if (!label) fail(`Point ${n}: the name can't be empty`);
    if (label.length > LABEL_MAX) fail(`Point ${n}: keep the name under ${LABEL_MAX} characters`);
    const lower = label.toLowerCase();
    if (seenLabels.has(lower)) fail(`“${label}” is in the table twice (points ${seenLabels.get(lower)} and ${n})`);
    seenLabels.set(lower, n);

    if (r.crossed !== undefined && !Array.isArray(r.crossed)) fail(`Point ${n}: reload the page and try again`);
    // only ids of this program's plans; unknown / deleted ones are dropped
    const crossed = [...new Set((r.crossed || []).map(String))].filter(
      (id) => mongoose.Types.ObjectId.isValid(id) && planIds.has(id)
    );
    return { key, label, crossed };
  });
};

const saveTable = async (programId, input, admin) => {
  assertSupported(programId);
  const version = input?.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 0) fail("Please reload the page and try again");
  const rows = await cleanRows(programId, input.rows);

  const stored = await ComparisonTable.findOne({ programId }).select("version").lean();
  if ((stored?.version || 0) !== version) fail(CONFLICT, 409);

  const set = { rows, updatedBy: admin?._id || null, updatedByName: admin?.fullName || admin?.name || "" };
  if (stored) {
    const doc = await ComparisonTable.findOneAndUpdate({ programId, version }, { $set: set, $inc: { version: 1 } }, { new: true }).lean();
    if (!doc) fail(CONFLICT, 409);
  } else {
    try {
      await ComparisonTable.create({ programId, ...set, version: 1 });
    } catch (err) {
      if (err?.code === 11000) fail(CONFLICT, 409);
      throw err;
    }
  }
  cache.delete(programId);
  return getAdminTable(programId);
};

module.exports = { getPublicTable, getAdminTable, saveTable, SUPPORTED, _internal: { defaultRows, websitePlans } };
