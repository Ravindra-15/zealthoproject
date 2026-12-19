/**
 * ADMIN — Yoga types (YogaT20 video categories)
 *   GET    /api/admin/yoga-types?programId=yogat20      (any admin; includes hidden)
 *   POST   /api/admin/yoga-types                         (super admin) { programId, label, description?, displayOrder? }
 *   PUT    /api/admin/yoga-types/:id                     (super admin) { programId, label?, description?, isActive?, displayOrder? }
 *   DELETE /api/admin/yoga-types/:id?programId=yogat20   (super admin) — only when no videos use it
 */
const mongoose = require("mongoose");
const ClinicalVideo = require("../models/ClinicalVideo");
const { listTypes, createType, updateType, deleteType, isManaged } = require("../services/yogaType.service");

const badProgram = (programId) => !programId || !isManaged(programId);
const fail = (res, status, message) => res.status(status).json({ success: false, message });

const list = async (req, res) => {
  try {
    const { programId } = req.query;
    if (badProgram(programId)) return fail(res, 400, "Yoga types are managed for YogaT20 only");
    const types = await listTypes(programId, { includeHidden: true });
    // how many videos each type holds — shown in the manager
    const counts = await ClinicalVideo.aggregate([
      { $match: { programId } },
      { $group: { _id: "$yogaType", n: { $sum: 1 } } },
    ]);
    const byKey = Object.fromEntries(counts.map((c) => [c._id, c.n]));
    return res.status(200).json({
      success: true,
      data: { types: types.map((t) => ({ ...t, videoCount: byKey[t.key] || 0 })) },
    });
  } catch (err) {
    console.error("[ADMIN YOGA TYPES LIST ERROR]:", err);
    return fail(res, 500, "Failed to load yoga types");
  }
};

const create = async (req, res) => {
  try {
    const { programId, label, description, displayOrder } = req.body || {};
    if (badProgram(programId)) return fail(res, 400, "Yoga types are managed for YogaT20 only");
    const r = await createType(programId, { label, description, displayOrder });
    if (r.error) return fail(res, 400, r.error);
    return res.status(201).json({ success: true, message: "Yoga type added", data: { type: r.type } });
  } catch (err) {
    console.error("[ADMIN YOGA TYPE CREATE ERROR]:", err);
    return fail(res, 500, "Failed to add yoga type");
  }
};

const update = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 400, "Invalid yoga type");
    const { programId, label, description, isActive, displayOrder } = req.body || {};
    if (badProgram(programId)) return fail(res, 400, "Yoga types are managed for YogaT20 only");
    const r = await updateType(programId, req.params.id, { label, description, isActive, displayOrder });
    if (r.error) return fail(res, r.status || 400, r.error);
    return res.status(200).json({ success: true, message: "Yoga type saved", data: { type: r.type } });
  } catch (err) {
    console.error("[ADMIN YOGA TYPE UPDATE ERROR]:", err);
    return fail(res, 500, "Failed to save yoga type");
  }
};

const remove = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 400, "Invalid yoga type");
    const programId = req.query.programId || req.body?.programId;
    if (badProgram(programId)) return fail(res, 400, "Yoga types are managed for YogaT20 only");
    const r = await deleteType(programId, req.params.id);
    if (r.error) return fail(res, r.status || 400, r.error);
    return res.status(200).json({ success: true, message: "Yoga type deleted" });
  } catch (err) {
    console.error("[ADMIN YOGA TYPE DELETE ERROR]:", err);
    return fail(res, 500, "Failed to delete yoga type");
  }
};

module.exports = { list, create, update, remove };
