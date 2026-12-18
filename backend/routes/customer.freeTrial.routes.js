const express = require("express");
const router = express.Router();

const { getStatus, requestTrial, getPublicSettings } = require("../controllers/customer.freeTrial.controller");
const { protect } = require("../middleware/auth.middleware");

// 🌐 public — trial on/off + length for the landing page
router.get("/settings", getPublicSettings);

router.use(protect);

router.get("/status", getStatus);
router.post("/request", requestTrial);

module.exports = router;
