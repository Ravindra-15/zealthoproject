/**
 * ============================================================
 * CUSTOMER — daily program video
 * ============================================================
 * GET  /api/customer/clinical-videos/current?programId=&yogaType=
 * GET  /api/customer/clinical-videos/yoga-types?programId=
 * POST /api/customer/clinical-videos/:videoId/complete
 *
 * Which video a user gets (all times in the USER's own timezone — see
 * utils/videoSchedule.js):
 *   1. a special video that is live right now (dated special, or the older
 *      publishAt / scheduledDate kinds) — newest wins
 *   2. the queue video they already finished in today's video day
 *      (04:00 → 04:00) → "completed today"
 *   3. the next unwatched queue video that has become available
 *      (uploads go live at the next 4 AM, or the video's own publish time)
 *
 * Access:
 *   • an active, already-started subscription is required
 *   • trial users only get free-trial videos; plan users only regular ones
 *     (buying during a trial switches them to regular videos at once)
 *   • YogaT20 yoga types are admin-managed; hidden ones serve nothing
 *   • a video can only be completed while it's actually available to them
 * ============================================================
 */
const ClinicalVideo = require("../models/ClinicalVideo");
const UserVideoProgress = require("../models/UserVideoProgress");
const ProgramSubscription = require("../models/ProgramSubscription");
const User = require("../models/User");
const { listTypes, isValidType } = require("../services/yogaType.service");
const {
  currentDayStart,
  queueAvailableAt,
  specialWindow,
  isVideoAvailableNow,
  addDaysStr,
} = require("../utils/videoSchedule");
const { getZonedDateStr, DEFAULT_TIMEZONE } = require("../utils/timezone");

const ALLOWED_PROGRAMS = ["yogat20", "diabmukt", "mommyfit", "slimfitter"];
const QUEUE_SCAN_LIMIT = 300;

// fields a user may see (no admin-only data)
const PUBLIC_FIELDS =
  "programId yogaType title videoUrl youtubeVideoId thumbnailUrl displayOrder isFreeTrial publishTime publishDate publishAt scheduledDate createdAt duration";

// The subscription that decides access: already started, still running.
// A paid plan wins over a trial (a trial is ended on purchase anyway).
const getActiveSubscription = async (userId, programId) => {
  const now = new Date();
  return ProgramSubscription.findOne({
    programId,
    status: "active",
    endDate: { $gt: now },
    $and: [
      { $or: [{ customer: userId }, { doctor: userId }] },
      { $or: [{ startDate: { $lte: now } }, { startDate: null }] },
    ],
  })
    .sort({ isTrial: 1, endDate: -1 })
    .lean();
};

const userZone = async (userId) => {
  const u = await User.findById(userId).select("timezone").lean();
  return u?.timezone || DEFAULT_TIMEZONE;
};

const poolFilter = (sub) => (sub.isTrial ? { isFreeTrial: true } : { isFreeTrial: { $ne: true } });
const inPool = (video, sub) => !!video && !!video.isFreeTrial === !!sub.isTrial;

// ============================================
// 🧘 GET YOGA TYPES (visible ones)
// ============================================
const getYogaTypes = async (req, res) => {
  try {
    const { programId } = req.query;
    if (!programId || !ALLOWED_PROGRAMS.includes(programId)) {
      return res.status(400).json({ success: false, message: "Valid programId is required" });
    }
    const types = await listTypes(programId);
    return res.status(200).json({
      success: true,
      data: { types: types.map((t) => ({ key: t.key, label: t.label, description: t.description || "" })) },
    });
  } catch (err) {
    console.error("[CUSTOMER YOGA TYPES ERROR]:", err);
    return res.status(500).json({ success: false, message: "Failed to load yoga types" });
  }
};

// ============================================
// 🎬 GET CURRENT VIDEO FOR USER
// ============================================
const getCurrentVideo = async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ success: false, message: "Unauthorized" });

    const { programId } = req.query;
    if (!programId || !ALLOWED_PROGRAMS.includes(programId)) {
      return res.status(400).json({ success: false, message: "Valid programId is required" });
    }
    const yogaType = req.query.yogaType || "normal_yoga";
    if (typeof yogaType !== "string" || !(await isValidType(programId, yogaType))) {
      return res.status(400).json({ success: false, message: "Invalid yogaType" });
    }

    const activeSub = await getActiveSubscription(userId, programId);
    if (!activeSub) {
      return res.status(403).json({ success: false, message: "You do not have an active subscription for this program." });
    }

    const tz = await userZone(userId);
    const now = new Date();
    const base = { programId, yogaType, isActive: true, ...poolFilter(activeSub) };

    // 1️⃣ SPECIALS live right now (dated in the user's zone, or legacy kinds)
    const today = getZonedDateStr(now, tz);
    const specials = await ClinicalVideo.find({
      ...base,
      $or: [
        { publishDate: { $gte: addDaysStr(today, -2), $lte: addDaysStr(today, 1) } },
        { publishAt: { $ne: null, $lte: now, $gt: new Date(now.getTime() - 24 * 60 * 60 * 1000) } },
        { scheduledDate: { $ne: null, $gte: new Date(now.getTime() - 48 * 60 * 60 * 1000), $lte: now } },
      ],
    })
      .select(PUBLIC_FIELDS)
      .lean();

    const live = specials
      .map((v) => ({ v, w: specialWindow(v, tz) }))
      .filter(({ w }) => w && w[0] <= now && now < w[1])
      .sort((a, b) => b.w[0] - a.w[0])[0];

    if (live) {
      const progress = await UserVideoProgress.exists({ user: userId, video: live.v._id });
      return res.status(200).json({
        success: true,
        data: { video: live.v, completedToday: !!progress, isScheduled: true },
      });
    }

    // 2️⃣ already finished a video in today's video day (04:00 → 04:00)?
    const dayStart = currentDayStart(now, tz);
    const doneToday = await UserVideoProgress.find({
      user: userId,
      programId,
      yogaType,
      completedAt: { $gte: dayStart },
    })
      .sort({ completedAt: -1 })
      .populate({ path: "video", select: PUBLIC_FIELDS })
      .lean();
    // only a video from the user's CURRENT pool counts — so someone who just
    // bought a plan gets their first regular video right away
    const finished = doneToday.find((p) => p.video && inPool(p.video, activeSub) && p.video.isActive !== false);
    if (finished) {
      return res.status(200).json({
        success: true,
        data: { video: finished.video, completedToday: true, isScheduled: false },
      });
    }

    // 3️⃣ next unwatched QUEUE video that is available to this user now
    const completedIds = await UserVideoProgress.distinct("video", { user: userId, programId, yogaType });
    const queue = await ClinicalVideo.find({
      ...base,
      publishDate: null,
      publishAt: null,
      scheduledDate: null,
      _id: { $nin: completedIds },
    })
      .select(PUBLIC_FIELDS)
      .sort({ displayOrder: 1, createdAt: 1 })
      .limit(QUEUE_SCAN_LIMIT)
      .lean();

    const ready = queue.find((v) => queueAvailableAt(v, tz) <= now);
    if (ready) {
      return res.status(200).json({
        success: true,
        data: { video: ready, completedToday: false, isScheduled: false },
      });
    }

    // nothing ready yet — tell the app when the next one unlocks
    const nextAt = queue.map((v) => queueAvailableAt(v, tz)).sort((a, b) => a - b)[0] || null;
    return res.status(200).json({
      success: true,
      data: {
        video: null,
        completedToday: false,
        isScheduled: false,
        nextAvailableAt: nextAt,
        message: nextAt ? "Your next video unlocks soon. Check back later!" : "No more videos in this queue. Check back later!",
      },
    });
  } catch (err) {
    console.error("[CUSTOMER GET CURRENT VIDEO ERROR]:", err);
    return res.status(500).json({ success: false, message: "Failed to fetch video" });
  }
};

// ============================================
// ✅ MARK VIDEO COMPLETE
// ============================================
const markComplete = async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ success: false, message: "Unauthorized" });

    const { videoId } = req.params;
    if (!/^[a-f\d]{24}$/i.test(String(videoId || ""))) {
      return res.status(400).json({ success: false, message: "Invalid video" });
    }

    const video = await ClinicalVideo.findById(videoId).lean();
    if (!video || video.isActive === false) {
      return res.status(404).json({ success: false, message: "Video not found" });
    }

    const activeSub = await getActiveSubscription(userId, video.programId);
    if (!activeSub) {
      return res.status(403).json({ success: false, message: "You do not have an active subscription for this program." });
    }

    // 🆓 trial ↔ regular isolation holds even for direct API calls
    if (!inPool(video, activeSub)) {
      return res.status(403).json({ success: false, message: "This video isn't available on your current plan." });
    }
    // 🧘 hidden / deleted yoga type → not available
    if (!(await isValidType(video.programId, video.yogaType))) {
      return res.status(403).json({ success: false, message: "This video isn't available right now." });
    }
    // ⏰ can't complete a video before it goes live (or after a special ended)
    const existing = await UserVideoProgress.findOne({ user: userId, video: videoId }).lean();
    if (existing) {
      return res.status(200).json({ success: true, message: "Already marked complete", data: { progress: existing } });
    }
    const tz = await userZone(userId);
    if (!isVideoAvailableNow(video, tz)) {
      return res.status(403).json({ success: false, message: "This video isn't available yet." });
    }

    const progress = await UserVideoProgress.create({
      user: userId,
      video: videoId,
      programId: video.programId,
      yogaType: video.yogaType,
      completedAt: new Date(),
    });

    return res.status(201).json({ success: true, message: "Marked as complete", data: { progress } });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(200).json({ success: true, message: "Already marked complete" });
    }
    console.error("[CUSTOMER MARK COMPLETE ERROR]:", err);
    return res.status(500).json({ success: false, message: "Failed to mark complete" });
  }
};

module.exports = { getCurrentVideo, markComplete, getYogaTypes };
