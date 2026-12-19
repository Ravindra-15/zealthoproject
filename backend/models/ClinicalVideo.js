/**
 * ============================================
 * ClinicalVideo — admin-uploaded yoga videos
 * ============================================
 * Date / publish logic:
 *   - publishAt: null + scheduledDate: null → regular queue (one per day).
 *   - publishAt: set → goes live at that exact UTC instant and stays the
 *                      "special" video for 24h. Newest passed publishAt wins,
 *                      so a later-scheduled video overrides an earlier one.
 *   - scheduledDate: set → LEGACY calendar-day special (kept for old data).
 * ============================================
 */

const mongoose = require("mongoose");

const clinicalVideoSchema = new mongoose.Schema(
  {
    programId: {
      type: String,
      enum: ["yogat20", "diabmukt", "mommyfit", "slimfitter"],
      required: true,
      index: true,
    },

    // YogaT20 types are admin-managed (models/YogaType) — checked in the
    // controllers; here only the key shape is enforced
    yogaType: {
      type: String,
      match: /^[a-z0-9_]{2,40}$/,
      required: true,
      index: true,
    },

    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },

    videoUrl: {
      type: String,
      required: true,
      trim: true,
    },

    // 🎬 Parsed YouTube video ID — used for embedding + thumbnail derivation
    youtubeVideoId: {
      type: String,
      default: null,
      trim: true,
    },

    // 🖼️ Optional now — thumbnails are derived from the YouTube URL on the
    // client. Kept for backward compatibility with older uploaded files.
    thumbnailUrl: {
      type: String,
      default: "",
      trim: true,
    },

    // 📅 LEGACY calendar-day special (kept so old data still works)
    scheduledDate: {
      type: Date,
      default: null,
      index: true,
    },

    // ⏰ LEGACY precise UTC publish instant (special for 24h). New uploads
    // use publishTime / publishDate below instead.
    publishAt: {
      type: Date,
      default: null,
      index: true,
    },

    // 🌅 Publish time in EACH USER's own timezone ("HH:MM", default 04:00).
    // No publishDate → queue video, available from the next publishTime after
    // upload. With publishDate ("YYYY-MM-DD") → special for that date, live
    // for 24h from that local time. See utils/videoSchedule.js.
    publishTime: {
      type: String,
      default: "04:00",
      match: /^([01]\d|2[0-3]):[0-5]\d$/,
    },
    publishDate: {
      type: String,
      default: null,
      match: /^\d{4}-\d{2}-\d{2}$/,
      index: true,
    },

    displayOrder: {
      type: Number,
      default: 99,
      min: 1,
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    duration: {
      type: String,
      default: "",
      trim: true,
    },

    // 🆓 Free-trial-only video (YogaT20) — trial users are shown ONLY
    // isFreeTrial:true videos, regular/purchased users only ever see
    // isFreeTrial:false (or unset, for all pre-existing videos) ones.
    // Same CMS, same scheduling logic, isolated by this one flag.
    isFreeTrial: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  { timestamps: true }
);

clinicalVideoSchema.index({ programId: 1, yogaType: 1, displayOrder: 1 });
clinicalVideoSchema.index({ programId: 1, scheduledDate: 1 });
// ⚡ Fast lookup for live time-scheduled specials
clinicalVideoSchema.index({ programId: 1, yogaType: 1, publishAt: 1 });

module.exports = mongoose.model("ClinicalVideo", clinicalVideoSchema);