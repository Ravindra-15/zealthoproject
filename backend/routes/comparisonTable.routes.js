/**
 * PLAN COMPARISON TABLE — routes
 *  publicRouter → /api/comparison-table/:programId          (website, no login)
 *  adminRouter  → /api/admin/comparison-table/:programId    (super admin)
 */

const express = require("express");
const rateLimit = require("express-rate-limit");
const service = require("../services/comparisonTable.service");
const { protectAdmin, requireSuperAdmin } = require("../middleware/admin.auth.middleware");

const readLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many requests. Please slow down." },
});
const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many saves. Please wait a moment." },
});

const send = (res, err, fallback) => {
  if (err?.status) return res.status(err.status).json({ success: false, message: err.message });
  console.error(`[COMPARISON TABLE] ${fallback}:`, err);
  return res.status(500).json({ success: false, message: fallback });
};

const publicRouter = express.Router();
publicRouter.get("/:programId", readLimiter, async (req, res) => {
  try {
    res.set("Cache-Control", "no-cache");
    return res.json({ success: true, data: await service.getPublicTable(req.params.programId) });
  } catch (err) {
    return send(res, err, "Couldn't load the comparison table");
  }
});

const adminRouter = express.Router();
adminRouter.use(protectAdmin, requireSuperAdmin);
adminRouter.get("/:programId", readLimiter, async (req, res) => {
  try {
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, data: await service.getAdminTable(req.params.programId) });
  } catch (err) {
    return send(res, err, "Couldn't load the comparison table");
  }
});
adminRouter.put("/:programId", writeLimiter, async (req, res) => {
  try {
    const data = await service.saveTable(req.params.programId, req.body || {}, req.admin);
    return res.json({ success: true, message: "Comparison table saved", data });
  } catch (err) {
    return send(res, err, "Couldn't save the comparison table");
  }
});

module.exports = { publicRouter, adminRouter };
