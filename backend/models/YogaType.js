/**
 * Yoga types (video categories) managed by the super admin — YogaT20.
 * `key` is the stable id stored on videos / progress (never changes);
 * `label` is what users see. Deleting is a soft delete (deletedAt) so a key
 * is never reused for something else and the defaults are never re-seeded.
 */
const mongoose = require("mongoose");

const yogaTypeSchema = new mongoose.Schema(
  {
    programId: { type: String, required: true, enum: ["yogat20", "diabmukt", "mommyfit", "slimfitter"], index: true },
    key: { type: String, required: true, trim: true, match: /^[a-z0-9_]{2,40}$/ },
    label: { type: String, required: true, trim: true, minlength: 2, maxlength: 40 },
    description: { type: String, trim: true, maxlength: 200, default: "" },
    isActive: { type: Boolean, default: true }, // false = hidden from users
    displayOrder: { type: Number, default: 1, min: 1, max: 999 },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

yogaTypeSchema.index({ programId: 1, key: 1 }, { unique: true });

module.exports = mongoose.model("YogaType", yogaTypeSchema);
