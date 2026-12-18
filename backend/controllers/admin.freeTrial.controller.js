/**
 * ADMIN MODULE — Free Trial Approval Controller (YogaT20)
 */

const freeTrialService = require("../services/admin.freeTrial.service");
const { isSuperAdmin, maskEmail } = require("../utils/adminAccess");
const { getTrialSettings, updateTrialSettings } = require("../services/trialSettings.service");

// GET /api/admin/trial-requests
const list = async (req, res) => {
  try {
    const { status, page, limit } = req.query;
    const result = await freeTrialService.listRequests({ status, page, limit });

    // 🫥 Portal admins see the requester's email masked — super admin sees it in full.
    if (!isSuperAdmin(req.admin)) {
      result.requests = result.requests.map((r) => ({
        ...r,
        user: r.user ? { ...r.user, email: maskEmail(r.user.email) } : r.user,
      }));
    }

    return res.status(200).json({ success: true, data: result });
  } catch (err) {
    console.error("[ADMIN TRIAL LIST ERROR]:", err);
    return res.status(500).json({ success: false, message: "Failed to fetch trial requests" });
  }
};

// GET /api/admin/trial-requests/pending-count
const getPendingCount = async (req, res) => {
  try {
    const count = await freeTrialService.getPendingCount();
    return res.status(200).json({ success: true, data: { count } });
  } catch (err) {
    console.error("[ADMIN TRIAL COUNT ERROR]:", err);
    return res.status(500).json({ success: false, message: "Failed to fetch pending count" });
  }
};

// POST /api/admin/trial-requests/:id/approve
const approve = async (req, res) => {
  try {
    const result = await freeTrialService.approveRequest(req.params.id, req.admin._id);
    if (result.error) {
      return res.status(result.error.status).json({ success: false, message: result.error.message });
    }
    return res.status(200).json({ success: true, message: "Trial approved", data: result });
  } catch (err) {
    console.error("[ADMIN TRIAL APPROVE ERROR]:", err);
    return res.status(500).json({ success: false, message: "Failed to approve request" });
  }
};

// POST /api/admin/trial-requests/:id/reject
const reject = async (req, res) => {
  try {
    const { reason } = req.body;
    const result = await freeTrialService.rejectRequest(req.params.id, req.admin._id, reason);
    if (result.error) {
      return res.status(result.error.status).json({ success: false, message: result.error.message });
    }
    return res.status(200).json({ success: true, message: "Trial request rejected", data: result });
  } catch (err) {
    console.error("[ADMIN TRIAL REJECT ERROR]:", err);
    return res.status(500).json({ success: false, message: "Failed to reject request" });
  }
};

// GET /api/admin/trial-requests/settings — any admin can view
const getSettings = async (req, res) => {
  try {
    const settings = await getTrialSettings("yogat20");
    return res.status(200).json({ success: true, data: { settings } });
  } catch (err) {
    console.error("[ADMIN TRIAL SETTINGS ERROR]:", err);
    return res.status(500).json({ success: false, message: "Failed to load trial settings" });
  }
};

// PUT /api/admin/trial-requests/settings — super admin only (route)
// Body: { enabled?, durationDays?, cooldownMonths? }
const updateSettings = async (req, res) => {
  try {
    const { enabled, durationDays, cooldownMonths } = req.body || {};
    const result = await updateTrialSettings("yogat20", { enabled, durationDays, cooldownMonths }, req.admin._id);
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    return res.status(200).json({ success: true, message: "Trial settings saved", data: { settings: result.settings } });
  } catch (err) {
    console.error("[ADMIN TRIAL SETTINGS SAVE ERROR]:", err);
    return res.status(500).json({ success: false, message: "Failed to save trial settings" });
  }
};

module.exports = { list, getPendingCount, approve, reject, getSettings, updateSettings };
