/**
 * ADMIN MODULE — Broadcast Message Validator
 * Mirrors the doctor-bio validation pattern: body arrives as sanitized
 * HTML (client-side DOMPurify, same as Doctor.shortBio) — this just
 * enforces length limits, it doesn't re-sanitize.
 */

const { MESSAGE_LIMITS, DOCTOR_MESSAGES_ENABLED } = require("../utils/messageConstants");
const { PROGRAM_IDS } = require("../models/BroadcastMessage");
const { SEGMENT_KEYS } = require("../utils/broadcastSegments");
const { sanitizeRichText } = require("../utils/sanitizeRichText");

// 🎯 recipient group — only for customer messages; missing → "all" (older clients)
const readSegment = (audienceType, raw) => {
  if (audienceType !== "customers") return { segment: "all" };
  if (raw === undefined || raw === null || raw === "") return { segment: "all" };
  if (typeof raw !== "string" || !SEGMENT_KEYS.includes(raw)) {
    return { error: `segment must be one of: ${SEGMENT_KEYS.join(", ")}` };
  }
  return { segment: raw };
};

const isNonEmptyString = (val) => typeof val === "string" && val.trim().length > 0;

const countVisibleChars = (html) => {
  if (typeof html !== "string") return 0;
  const textOnly = html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  return textOnly.trim().length;
};

const validateSendMessage = (req, res, next) => {
  const { title, body, audienceType, programId } = req.body;

  if (!isNonEmptyString(title)) {
    return res.status(400).json({ success: false, message: "Title is required" });
  }
  if (title.trim().length > MESSAGE_LIMITS.TITLE_MAX) {
    return res.status(400).json({
      success: false,
      message: `Title cannot exceed ${MESSAGE_LIMITS.TITLE_MAX} characters`,
    });
  }

  if (!isNonEmptyString(body)) {
    return res.status(400).json({ success: false, message: "Body is required" });
  }
  if (body.length > MESSAGE_LIMITS.BODY_MAX * 10) {
    return res.status(400).json({ success: false, message: "Body HTML too large" });
  }
  // 🛡️ clean on the server too — the page's DOMPurify can be skipped by a direct request
  const cleanBody = sanitizeRichText(body);
  const visibleBodyLength = countVisibleChars(cleanBody);
  if (visibleBodyLength === 0) {
    return res.status(400).json({ success: false, message: "Body is required" });
  }
  if (visibleBodyLength > MESSAGE_LIMITS.BODY_MAX) {
    return res.status(400).json({
      success: false,
      message: `Body cannot exceed ${MESSAGE_LIMITS.BODY_MAX} characters`,
    });
  }
  if (!["customers", "doctors"].includes(audienceType)) {
    return res.status(400).json({
      success: false,
      message: "audienceType must be 'customers' or 'doctors'",
    });
  }

  if (audienceType === "doctors" && !DOCTOR_MESSAGES_ENABLED) {
    return res.status(403).json({
      success: false,
      message: "Sending messages to doctors is currently disabled",
    });
  }

  if (audienceType === "customers" && !PROGRAM_IDS.includes(programId)) {
    return res.status(400).json({
      success: false,
      message: `programId must be one of: ${PROGRAM_IDS.join(", ")}`,
    });
  }

  // 📨 channels — sent as a JSON array (multipart form) or a comma list;
  // missing → email only (older clients)
  let channels = req.body.channels;
  if (typeof channels === "string") {
    try {
      channels = JSON.parse(channels);
    } catch {
      channels = channels.split(",");
    }
  }
  if (channels === undefined) channels = ["email"];
  if (!Array.isArray(channels) || channels.some((c) => !["email", "whatsapp"].includes(c))) {
    return res.status(400).json({ success: false, message: "channels must be 'email' and/or 'whatsapp'" });
  }
  channels = [...new Set(channels)];
  if (channels.length === 0) {
    return res.status(400).json({ success: false, message: "Pick at least one way to send: Email or WhatsApp" });
  }

  const seg = readSegment(audienceType, req.body.segment);
  if (seg.error) return res.status(400).json({ success: false, message: seg.error });

  req.body.channels = channels;
  req.body.segment = seg.segment;
  req.body.title = title.trim();
  req.body.body = cleanBody;
  next();
};

const validateRecipientCountQuery = (req, res, next) => {
  const { audienceType, programId } = req.query;

  if (!["customers", "doctors"].includes(audienceType)) {
    return res.status(400).json({
      success: false,
      message: "audienceType must be 'customers' or 'doctors'",
    });
  }
  if (audienceType === "doctors" && !DOCTOR_MESSAGES_ENABLED) {
    return res.status(403).json({
      success: false,
      message: "Sending messages to doctors is currently disabled",
    });
  }
  if (audienceType === "customers" && !PROGRAM_IDS.includes(programId)) {
    return res.status(400).json({
      success: false,
      message: `programId must be one of: ${PROGRAM_IDS.join(", ")}`,
    });
  }

  const seg = readSegment(audienceType, req.query.segment);
  if (seg.error) return res.status(400).json({ success: false, message: seg.error });
  req.query.segment = seg.segment;

  next();
};

module.exports = { validateSendMessage, validateRecipientCountQuery };
