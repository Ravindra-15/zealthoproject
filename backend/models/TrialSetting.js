/**
 * Free-trial settings per program (super admin, Trial Approvals page).
 * One document per program — read through services/trialSettings.service.js,
 * which supplies the defaults when none has been saved yet.
 */
const mongoose = require("mongoose");

const trialSettingSchema = new mongoose.Schema(
  {
    programId: { type: String, required: true, unique: true, enum: ["yogat20"] },
    // switch new trial requests on / off (running trials are never cut short)
    enabled: { type: Boolean, default: true },
    // length of a trial, in days
    durationDays: { type: Number, default: 14, min: 1, max: 90 },
    // wait before the same user can take another trial (counted from the
    // start of their last trial); 0 = right after it ends
    cooldownMonths: { type: Number, default: 6, min: 0, max: 36 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model("TrialSetting", trialSettingSchema);
