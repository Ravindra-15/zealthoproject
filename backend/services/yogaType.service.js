/**
 * ============================================================
 * YOGA TYPES — video categories (Normal / Chair / High Intensity …)
 * ============================================================
 * YogaT20's types are managed by the super admin (add / rename / hide /
 * delete / reorder). The other programs keep their original fixed keys, so
 * nothing changes for them.
 *
 *  • the 3 original types are seeded once per managed program
 *  • hidden (isActive:false) → users don't see the tab, no video is served
 *  • delete → soft delete, only when the type has no videos left
 * ============================================================
 */
const YogaType = require("../models/YogaType");
const ClinicalVideo = require("../models/ClinicalVideo");

const MANAGED_PROGRAMS = ["yogat20"];
const LEGACY_KEYS = ["normal_yoga", "chair_yoga", "high_intensity"];
const MAX_TYPES = 12;

const DEFAULTS = {
  yogat20: [
    { key: "normal_yoga", label: "Normal Yoga", displayOrder: 1 },
    { key: "chair_yoga", label: "Chair Yoga", displayOrder: 2 },
    { key: "high_intensity", label: "High Intensity Yoga", displayOrder: 3 },
  ],
};

const isManaged = (programId) => MANAGED_PROGRAMS.includes(programId);

// seed the defaults once (upserts — safe if two requests race)
const seeded = new Set();
const ensureDefaults = async (programId) => {
  if (!isManaged(programId) || seeded.has(programId)) return;
  await Promise.all(
    (DEFAULTS[programId] || []).map((d) =>
      YogaType.updateOne(
        { programId, key: d.key },
        { $setOnInsert: { programId, ...d, isActive: true } },
        { upsert: true }
      ).catch((err) => {
        if (err.code !== 11000) throw err;
      })
    )
  );
  seeded.add(programId);
};

const listTypes = async (programId, { includeHidden = false } = {}) => {
  if (!isManaged(programId)) return LEGACY_KEYS.map((key, i) => ({ key, label: key, isActive: true, displayOrder: i + 1, legacy: true }));
  await ensureDefaults(programId);
  const q = { programId, deletedAt: null };
  if (!includeHidden) q.isActive = true;
  return YogaType.find(q).sort({ displayOrder: 1, createdAt: 1 }).lean();
};

/**
 * Is `key` a usable type for this program?
 *  allowHidden: admins may still upload/edit videos for a hidden type
 */
const isValidType = async (programId, key, { allowHidden = false } = {}) => {
  if (typeof key !== "string" || !key) return false;
  if (!isManaged(programId)) return LEGACY_KEYS.includes(key);
  await ensureDefaults(programId);
  const q = { programId, key, deletedAt: null };
  if (!allowHidden) q.isActive = true;
  return !!(await YogaType.exists(q));
};

// "Chair Yoga (Seniors)" → "chair_yoga_seniors" (+ _2, _3 … if taken)
const slugFor = async (programId, label) => {
  const base = String(label).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 34) || "type";
  let key = base.length >= 2 ? base : `${base}_type`;
  for (let n = 2; await YogaType.exists({ programId, key }); n++) key = `${base}_${n}`;
  return key;
};

const cleanLabel = (v) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");

const createType = async (programId, { label, description, displayOrder }) => {
  if (!isManaged(programId)) return { error: "Yoga types can only be managed for YogaT20" };
  await ensureDefaults(programId);
  const name = cleanLabel(label);
  if (name.length < 2 || name.length > 40) return { error: "Name must be 2–40 characters" };
  const count = await YogaType.countDocuments({ programId, deletedAt: null });
  if (count >= MAX_TYPES) return { error: `You can have at most ${MAX_TYPES} yoga types` };
  const dup = await YogaType.exists({ programId, deletedAt: null, label: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") });
  if (dup) return { error: "A yoga type with this name already exists" };
  const order = Number.isInteger(Number(displayOrder)) && Number(displayOrder) >= 1 ? Number(displayOrder) : count + 1;
  const type = await YogaType.create({
    programId,
    key: await slugFor(programId, name),
    label: name,
    description: typeof description === "string" ? description.trim().slice(0, 200) : "",
    displayOrder: Math.min(order, 999),
  });
  return { type };
};

const updateType = async (programId, id, { label, description, isActive, displayOrder }) => {
  if (!isManaged(programId)) return { error: "Yoga types can only be managed for YogaT20" };
  const type = await YogaType.findOne({ _id: id, programId, deletedAt: null });
  if (!type) return { error: "Yoga type not found", status: 404 };

  if (label !== undefined) {
    const name = cleanLabel(label);
    if (name.length < 2 || name.length > 40) return { error: "Name must be 2–40 characters" };
    const dup = await YogaType.exists({
      programId,
      deletedAt: null,
      _id: { $ne: type._id },
      label: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
    });
    if (dup) return { error: "A yoga type with this name already exists" };
    type.label = name;
  }
  if (description !== undefined) type.description = typeof description === "string" ? description.trim().slice(0, 200) : "";
  if (displayOrder !== undefined) {
    const n = Number(displayOrder);
    if (!Number.isInteger(n) || n < 1 || n > 999) return { error: "Order must be a whole number from 1" };
    type.displayOrder = n;
  }
  if (isActive !== undefined) {
    if (typeof isActive !== "boolean") return { error: "isActive must be true or false" };
    if (!isActive && type.isActive) {
      // keep at least one visible type, or the dashboard would be empty
      const visible = await YogaType.countDocuments({ programId, deletedAt: null, isActive: true });
      if (visible <= 1) return { error: "Keep at least one yoga type visible" };
    }
    type.isActive = isActive;
  }
  await type.save();
  return { type: type.toObject() };
};

const deleteType = async (programId, id) => {
  if (!isManaged(programId)) return { error: "Yoga types can only be managed for YogaT20" };
  const type = await YogaType.findOne({ _id: id, programId, deletedAt: null });
  if (!type) return { error: "Yoga type not found", status: 404 };
  const videos = await ClinicalVideo.countDocuments({ programId, yogaType: type.key });
  if (videos > 0) {
    return { error: `This type still has ${videos} video${videos === 1 ? "" : "s"}. Delete or move them first — or hide the type instead.` };
  }
  if (type.isActive) {
    const visible = await YogaType.countDocuments({ programId, deletedAt: null, isActive: true });
    if (visible <= 1) return { error: "Keep at least one yoga type visible" };
  }
  type.deletedAt = new Date();
  type.isActive = false;
  await type.save();
  return { ok: true };
};

module.exports = { MANAGED_PROGRAMS, LEGACY_KEYS, isManaged, listTypes, isValidType, createType, updateType, deleteType, ensureDefaults };
