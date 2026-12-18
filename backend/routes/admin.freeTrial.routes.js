const express = require("express");
const router = express.Router();

const { list, getPendingCount, approve, reject, getSettings, updateSettings } = require("../controllers/admin.freeTrial.controller");
const { protectAdmin, requireSuperAdmin } = require("../middleware/admin.auth.middleware");

router.use(protectAdmin);

router.get("/pending-count", getPendingCount);
// ⚙️ trial on/off, length, gap between trials — super admin edits
router.get("/settings", getSettings);
router.put("/settings", requireSuperAdmin, updateSettings);
router.get("/", list);
router.post("/:id/approve", approve);
router.post("/:id/reject", reject);

module.exports = router;
