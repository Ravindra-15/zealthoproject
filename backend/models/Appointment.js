/**
 * Appointment — scheduled booking between a User and a Doctor.
 *
 * Lifecycle: pending → confirmed → completed (or cancelled / no_show)
 * Different from Consultation (post-event record).
 * Designed to integrate with future booking + payment systems.
 */

const mongoose = require("mongoose");

const APPOINTMENT_STATUSES = [
  "pending",     // Booked, awaiting payment/confirmation
  "confirmed",   // Paid + confirmed, upcoming
  "completed",   // Past, consultation finished
  "cancelled",   // Cancelled by user/doctor/admin
  "no_show",     // Patient didn't show
];

const PAYMENT_STATUSES = ["unpaid", "paid", "refunded", "failed"];

const appointmentSchema = new mongoose.Schema(
  {
    // ============================================
    // 🔗 RELATIONSHIPS
    // ============================================
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    doctor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Doctor",
      required: true,
      index: true,
    },

    // ============================================
    // 📸 SNAPSHOT FIELDS (preserved if user/doctor renamed/deleted)
    // ============================================
    patientName: {
      type: String,
      required: true,
      trim: true,
    },

    doctorName: {
      type: String,
      required: true,
      trim: true,
    },
    // ============================================
    // 🌐 PLATFORM / PROGRAM SOURCE
    // ============================================
    platform: {
      type: String,
      default: "zealtho",
      trim: true,
    },

    // ============================================
    // 🗂️ CASE (one health problem + its follow-ups)
    // ============================================
    // null on appointments booked before cases existed
    case: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PatientCase",
      default: null,
      index: true,
    },

    // "new" → first visit for a problem (new case)
    // "follow_up" → a later visit in an existing case
    visitType: {
      type: String,
      enum: ["new", "follow_up"],
      default: "new",
    },

    // true when this follow-up was charged the follow-up price (a follow-up
    // after the follow-up period / limit is charged the new price → false)
    followUpPriced: {
      type: Boolean,
      default: false,
    },

    // ============================================
    // 🗓️ SCHEDULING
    // ============================================
    scheduledAt: {
      type: Date,
      required: true,
      index: true,
    },

    durationMinutes: {
      type: Number,
      default: 30,
      min: 1,
      max: 240,
    },

    // ============================================
    // 💰 PAYMENT (placeholder until payment module ships)
    // ============================================
    fee: {
      type: Number,
      default: 0,
      min: 0,
    },

    paidWithCredit: {
      type: Boolean,
      default: false,
    },

    // True if this booking was funded by a subscription plan's free consultation
    paidWithPlanCredit: {
      type: Boolean,
      default: false,
    },

    // 🌍 Customer's display currency, resolved from their profile country
    // at booking time (see currency.util.js / exchangeRate.service.js).
    currency: {
      type: String,
      default: "USD",
    },

    // 💱 USD→currency rate frozen at the moment this booking was paid for,
    // so receipts always show the exact amount the customer actually paid
    // — never re-converted at today's rate on a later view/download.
    fxRateAtPurchase: {
      type: Number,
      default: 1,
    },

    // 🏷️ The fee exactly as the patient saw it, in `currency` (e.g. 999 for
    // ₹999 set by the admin). `fee` stays the USD amount PayPal charged.
    // null on older bookings — those show fee × fxRateAtPurchase.
    localFee: {
      type: Number,
      default: null,
      min: 0,
    },

    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: "unpaid",
      index: true,
    },

    // Gateway that processed this booking's payment ("mock"/"paypal"/etc) and
    // the gateway's own transaction/capture id, kept for refunds/reconciliation.
    // Both optional — older appointments predate this and simply have neither.
    paymentProvider: {
      type: String,
      default: "mock",
    },
    transactionId: {
      type: String,
      default: null,
    },

    // ============================================
    // 🔄 STATUS
    // ============================================
    status: {
      type: String,
      enum: APPOINTMENT_STATUSES,
      default: "pending",
      index: true,
    },

    // ============================================
    // 📝 OPTIONAL META
    // ============================================
    notes: {
      type: String,
      default: "",
      maxlength: 1000,
    },

    cancelledReason: {
      type: String,
      default: "",
      maxlength: 500,
    },
    // Who cancelled (user/doctor/admin)
    cancelledBy: {
      type: String,
      enum: ["user", "doctor", "admin"],
      default: null,
    },
    // When it was cancelled — NOT the same as updatedAt, which also
    // changes on unrelated edits (meetingLink, prescription, etc.).
    // Needed for time-windowed cancellation-rate checks (doctor flagging).
    cancelledAt: {
      type: Date,
      default: null,
    },

    // ============================================
    // 🔁 RESCHEDULE (max once before completion)
    // ============================================
    // How many times this appointment has been rescheduled (limit 1)
    rescheduleCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    // Reason given for the last reschedule
    rescheduleReason: {
      type: String,
      default: "",
      maxlength: 500,
    },

    // Who rescheduled it last (user/doctor)
    rescheduledBy: {
      type: String,
      enum: ["user", "doctor"],
      default: null,
    },

    // When it was last rescheduled
    rescheduledAt: {
      type: Date,
      default: null,
    },

    // Who marked it complete (user/doctor)
    completedBy: {
      type: String,
      enum: ["user", "doctor", "auto"], // auto = time ended, nobody clicked (appointmentAutoComplete.service)
      default: null,
    },

    // When it was marked complete
    completedAt: {
      type: Date,
      default: null,
    },

    // 🌟 Post-call feedback — null means "not yet decided" (still eligible
    // to prompt once the appointment is completed). Set once the customer
    // either submits feedback or explicitly dismisses the prompt.
    feedbackStatus: {
      type: String,
      enum: ["submitted", "skipped"],
      default: null,
    },

    // 🔗 Google Meet / Zoom link added by doctor before consultation
    meetingLink: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500,
      validate: {
        validator: function (v) {
          if (!v) return true; // empty is OK
          return /^https?:\/\/.+/.test(v); // must be http/https URL if provided
        },
        message: "Meeting link must be a valid URL",
      },
    },

    // 📤 Has the doctor sent the meeting link to the patient yet?
    meetingLinkSentAt: {
      type: Date,
      default: null,
    },

    // 🎥 How the link was created: "manual" (doctor pasted) or "google_meet" (auto)
    meetingProvider: {
      type: String,
      enum: ["manual", "google_meet"],
      default: "manual",
    },

    // 🕒 When the link was auto-generated (null for manual links)
    meetingGeneratedAt: {
      type: Date,
      default: null,
    },

    // 📤 Who sent the link: "auto" (system, right after booking/reschedule)
    // or "doctor" (Send button in the doctor panel)
    meetingLinkSentBy: {
      type: String,
      enum: ["auto", "doctor"],
      default: null,
    },

    // 🔑 Google ids of the room, kept so it can be closed later (cancel /
    // complete / no-show / link replaced). Internal only — select:false keeps
    // them out of every customer/doctor API response.
    meetingSpaceName: { type: String, default: null, select: false },
    meetingEventId: { type: String, default: null, select: false },

    // 🤖 Auto-link bookkeeping (meetingLink.service): tries so far, last
    // error, and a short lock so booking + cron never create two rooms.
    meetingAutoAttempts: { type: Number, default: 0, select: false },
    meetingAutoError: { type: String, default: "", maxlength: 300, select: false },
    meetingAutoLockAt: { type: Date, default: null, select: false },
    // 💊 Prescription written by doctor (editable anytime, before/after consult)
    prescription: {
      type: String,
      default: "",
      maxlength: 5000,
    },

    // 📤 Has the doctor sent the prescription to the patient yet?
    prescriptionSentAt: {
      type: Date,
      default: null,
    },

    // 🗒️ Doctor's private notes after the consultation, for their own future
    // reference. Never shown to the patient or admins — select: false keeps
    // it out of every query unless the doctor's own queries ask for it.
    doctorNotes: {
      type: String,
      default: "",
      maxlength: 5000,
      select: false,
    },

    doctorNotesUpdatedAt: {
      type: Date,
      default: null,
      select: false,
    },
    // 📧 Email reminder tracking — prevents duplicate sends
    reminded24hAt: {
      type: Date,
      default: null,
    },

    reminded1hAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true, versionKey: false }
);

// 🔧 Compound index — common admin query "newest appointments by status"
appointmentSchema.index({ status: 1, scheduledAt: -1 });
appointmentSchema.index({ user: 1, scheduledAt: -1 });
appointmentSchema.index({ doctor: 1, scheduledAt: -1 });
// Powers the doctor-cancellation-flagging checks (count within a rolling
// window, and "most recent N" lookups) — see doctorFlag.service.js.
appointmentSchema.index({ doctor: 1, cancelledBy: 1, cancelledAt: -1 });

// One appointment per PayPal capture — DB-level guard against duplicate
// bookings from a refreshed/double-submitted payment. Scoped to PayPal rows
// only, so older (mock/credit) appointments are never affected.
appointmentSchema.index(
  { transactionId: 1 },
  { unique: true, partialFilterExpression: { paymentProvider: "paypal" } }
);

module.exports = mongoose.model("Appointment", appointmentSchema);
module.exports.APPOINTMENT_STATUSES = APPOINTMENT_STATUSES;
module.exports.PAYMENT_STATUSES = PAYMENT_STATUSES;