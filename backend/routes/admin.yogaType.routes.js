const express = require("express");
const { list, create, update, remove } = require("../controllers/admin.yogaType.controller");
const { protectAdmin, requireSuperAdmin } = require("../middleware/admin.auth.middleware");

const router = express.Router();
router.use(protectAdmin);

router.get("/", list);
router.post("/", requireSuperAdmin, create);
router.put("/:id", requireSuperAdmin, update);
router.delete("/:id", requireSuperAdmin, remove);

module.exports = router;
