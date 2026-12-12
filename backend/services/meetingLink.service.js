/**
 * ============================================================
 * MEETING LINK SERVICE — automatic video-call link per appointment
 * ============================================================
 * After a booking is confirmed, a Google Meet link is created and sent to
 * BOTH the patient and the doctor on every channel:
 *   • in-app notification (+ the link shows on the appointment card)
 *   • email
 *   • WhatsApp — patient's WhatsApp number if saved, otherwise their phone
 *     number (WhatsApp is a mock until a provider is set, see whatsapp.service)
 *
 * Edge cases handled here (callers only call the helpers below):
 *   • Google fails / not configured → the doctor gets an in-app note to use
 *     "Generate Link"; the 15-min cron retries up to MAX_AUTO_ATTEMPTS times.
 *   • booking + cron at the same moment → a short lock means one room only.
 *   • cancelled while the room was being created → the new room is closed
 *     and nothing is sent.
 *   • reschedule (same doctor + patient) → same link, re-sent with the new time.
 *   • cancel → link removed from the appointment and the room is closed, so an
 *     old link can't be reused. Booking another doctor = a new appointment
 *     with its own new link.
 *   • "Mark Complete" opens 5 min after the start (hasJoinWindowOpened).
 *   • completed / no-show → room closed.
 *   • doctor pastes their own link / regenerates → the old auto room is closed.
 *   • doctor "Send" → the same delivery, with a 1-minute resend cooldown.
 *   • patient in Trash / deleted → nothing is sent to them.
 *
 * Never throws — a meeting-link problem must never fail a booking, cancel or
 * reschedule.
 * ============================================================
 */

const Appointment = require("../models/Appointment");
const User = require("../models/User");
const Doctor = require("../models/Doctor");
const Notification = require("../models/Notification");
const googleMeetService = require("./googleMeet.service");
const { sendMeetingLinkEmail } = require("./email.service");
const { sendWhatsApp } = require("./whatsapp.service");
const { formatInZone, DEFAULT_TIMEZONE } = require("../utils/timezone");

const ACTIVE_STATUSES = ["pending", "confirmed"];
const MAX_AUTO_ATTEMPTS = 5; // booking try + up to 4 cron retries
const LOCK_MS = 2 * 60 * 1000; // a crashed run frees the lock after 2 min
const COMPLETE_AFTER_START_MINUTES = 5; // "Mark Complete" opens 5 min after the start
const RESEND_COOLDOWN_MS = 60 * 1000;
const EMAIL_TIMEOUT_MS = 10000;
const DEFAULT_DURATION_MINUTES = 30;

const ALL_CHANNELS = { inApp: true, email: true, whatsapp: true };

// ============================================
// 🛠️ HELPERS
// ============================================
const durationOf = (appt) => Number(appt?.durationMinutes) || DEFAULT_DURATION_MINUTES;

const slotEndMs = (appt) => new Date(appt.scheduledAt).getTime() + durationOf(appt) * 60 * 1000;

// ✅ The consultation can be marked complete once the link has been sent
// AND the call has been running for COMPLETE_AFTER_START_MINUTES. The link
// now goes out right after booking, so the link alone can't mean "the call
// happened".
const hasJoinWindowOpened = (appt, now = Date.now()) =>
  !!appt?.scheduledAt && now >= new Date(appt.scheduledAt).getTime() + COMPLETE_AFTER_START_MINUTES * 60 * 1000;

const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "there";

// 📱 WhatsApp number for a patient: their saved WhatsApp number, else their
// phone (national number + country dial code). Most Indian users use the
// same number for both.
const patientWhatsAppNumber = (user) => {
  if (!user) return null;
  const wa = String(user.whatsapp || "").trim();
  if (wa.replace(/\D/g, "").length >= 7) return wa;
  if (user.phone) return `${user.countryCode || "+91"}${user.phone}`;
  return null;
};

const isRemovedUser = (u) => !!(u && (u.trashedAt || u.deletedAt));

const withTimeout = (promise, ms, label) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms)),
  ]);

const releaseLock = (appointmentId) =>
  Appointment.updateOne({ _id: appointmentId }, { $set: { meetingAutoLockAt: null } }).catch(() => {});

// ============================================
// 📨 DELIVER — in-app + email + WhatsApp to patient and doctor
// ============================================
/**
 * @param {Object} appt      appointment (needs _id, user, doctor, scheduledAt, meetingLink, names)
 * @param {Object} opts
 * @param {"booked"|"rescheduled"|"doctor"} opts.trigger
 *        "doctor" = the doctor pressed Send → only the patient is messaged
 * @param {{inApp?:boolean,email?:boolean,whatsapp?:boolean}} opts.channels
 */
const deliverMeetingLink = async (appt, { trigger = "booked", channels = ALL_CHANNELS } = {}) => {
  const result = { patient: {}, doctor: {} };
  try {
    const link = appt?.meetingLink;
    if (!link) return { skipped: "no_link" };
    const ch = { ...ALL_CHANNELS, ...channels };

    const [user, doctor] = await Promise.all([
      User.findById(appt.user)
        .select("fullName nickName email phone countryCode whatsapp timezone trashedAt deletedAt")
        .lean(),
      Doctor.findById(appt.doctor).select("fullName personalEmail phone timezone").lean(),
    ]);

    const patientName = user?.fullName || user?.nickName || appt.patientName || "Patient";
    const doctorName = doctor?.fullName || appt.doctorName || "your doctor";
    const userTz = user?.timezone || DEFAULT_TIMEZONE;
    const doctorTz = doctor?.timezone || DEFAULT_TIMEZONE;
    const userTime = formatInZone(appt.scheduledAt, userTz);
    const doctorTime = formatInZone(appt.scheduledAt, doctorTz);
    const durationMinutes = durationOf(appt);
    const metadata = { appointmentId: appt._id, meetingLink: link };

    const tasks = [];

    // 👤 PATIENT
    if (user && !isRemovedUser(user)) {
      const title =
        trigger === "rescheduled"
          ? "Meeting Link — New Time"
          : trigger === "doctor"
          ? "Meeting Link from Your Doctor"
          : "Meeting Link Ready";
      const body =
        trigger === "rescheduled"
          ? `Your consultation with ${doctorName} is now on ${userTime}. Your meeting link stays the same: ${link}`
          : `Your video call link for the consultation with ${doctorName} on ${userTime}: ${link}`;
      const waBody =
        trigger === "rescheduled"
          ? `Hi ${firstName(patientName)}, your Zealtho consultation with ${doctorName} has moved to ${userTime}. Your meeting link: ${link} (please don't share it).`
          : `Hi ${firstName(patientName)}, your Zealtho consultation with ${doctorName} is on ${userTime}. Join the video call here: ${link} (please don't share it).`;

      if (ch.inApp) {
        tasks.push(
          Notification.create({
            userId: appt.user,
            userType: "customer",
            type: "meeting_link",
            title,
            body,
            metadata: { ...metadata, doctorId: appt.doctor },
          })
            .then(() => (result.patient.inApp = "sent"))
            .catch((err) => {
              result.patient.inApp = "failed";
              console.log("MEETING LINK NOTIFY (patient) ERROR:", err.message);
            })
        );
      }
      if (ch.email) {
        tasks.push(
          (user.email
            ? withTimeout(
                sendMeetingLinkEmail({
                  to: user.email,
                  recipientName: patientName,
                  otherPartyName: doctorName,
                  scheduledAt: appt.scheduledAt,
                  meetingLink: link,
                  isDoctor: false,
                  timezone: userTz,
                  durationMinutes,
                  trigger,
                }),
                EMAIL_TIMEOUT_MS,
                "Email"
              ).then((ok) => (ok ? "sent" : "failed"))
            : Promise.resolve("skipped")
          )
            .catch(() => "failed")
            .then((s) => (result.patient.email = s))
        );
      }
      if (ch.whatsapp) {
        tasks.push(
          sendWhatsApp({ to: patientWhatsAppNumber(user), event: `meeting_link_${trigger}`, body: waBody }).then(
            (r) => (result.patient.whatsapp = r.status)
          )
        );
      }
    } else {
      result.patient.skipped = user ? "removed_user" : "no_user";
    }

    // 🩺 DOCTOR — not when the doctor sent it themselves
    if (doctor && trigger !== "doctor") {
      const title = trigger === "rescheduled" ? "Meeting Link — New Time" : "Meeting Link Ready";
      const body =
        trigger === "rescheduled"
          ? `Consultation with ${patientName} is now on ${doctorTime}. Same meeting link (sent to the patient too): ${link}`
          : `Video call link for ${patientName} on ${doctorTime} (sent to the patient too): ${link}`;
      const waBody =
        trigger === "rescheduled"
          ? `Hi ${firstName(doctorName)}, your Zealtho consultation with ${patientName} has moved to ${doctorTime}. Meeting link: ${link}`
          : `Hi ${firstName(doctorName)}, new Zealtho consultation with ${patientName} on ${doctorTime}. Meeting link: ${link}`;

      if (ch.inApp) {
        tasks.push(
          Notification.create({
            userId: appt.doctor,
            userType: "doctor",
            type: "meeting_link",
            title,
            body,
            metadata: { ...metadata, patientId: appt.user },
          })
            .then(() => (result.doctor.inApp = "sent"))
            .catch((err) => {
              result.doctor.inApp = "failed";
              console.log("MEETING LINK NOTIFY (doctor) ERROR:", err.message);
            })
        );
      }
      if (ch.email) {
        tasks.push(
          (doctor.personalEmail
            ? withTimeout(
                sendMeetingLinkEmail({
                  to: doctor.personalEmail,
                  recipientName: doctorName,
                  otherPartyName: patientName,
                  scheduledAt: appt.scheduledAt,
                  meetingLink: link,
                  isDoctor: true,
                  timezone: doctorTz,
                  durationMinutes,
                  trigger,
                }),
                EMAIL_TIMEOUT_MS,
                "Email"
              ).then((ok) => (ok ? "sent" : "failed"))
            : Promise.resolve("skipped")
          )
            .catch(() => "failed")
            .then((s) => (result.doctor.email = s))
        );
      }
      if (ch.whatsapp) {
        tasks.push(
          sendWhatsApp({ to: doctor.phone, event: `meeting_link_${trigger}_doctor`, body: waBody }).then(
            (r) => (result.doctor.whatsapp = r.status)
          )
        );
      }
    }

    await Promise.all(tasks);
    console.log(
      `[MEETING LINK] ${trigger} → appointment ${appt._id} | patient ${JSON.stringify(result.patient)} | doctor ${JSON.stringify(result.doctor)}`
    );
  } catch (err) {
    console.error("[MEETING LINK DELIVER ERROR]:", err.message);
    result.error = err.message;
  }
  return result;
};

// 🩺 The auto link couldn't be created → ask the doctor to use Generate Link
const notifyDoctorAutoLinkFailed = async (appt) => {
  try {
    const doctor = await Doctor.findById(appt.doctor).select("timezone").lean();
    await Notification.create({
      userId: appt.doctor,
      userType: "doctor",
      type: "meeting_link",
      title: "Meeting Link Needed",
      body: `We couldn't create the video call link for ${appt.patientName || "your patient"} on ${formatInZone(
        appt.scheduledAt,
        doctor?.timezone || DEFAULT_TIMEZONE
      )} automatically. We'll keep trying — or open the appointment, press "Generate Link" (or paste a link) and Send.`,
      metadata: { appointmentId: appt._id, patientId: appt.user },
    });
  } catch (err) {
    console.log("MEETING LINK FAILED-NOTIFY ERROR:", err.message);
  }
};

// ============================================
// 🤖 AUTO — create the link (if missing), mark it sent, deliver it
// ============================================
/**
 * Safe to call any number of times (booking, reschedule, cron retry).
 * @param {string} appointmentId
 * @param {Object} opts
 * @param {"booked"|"rescheduled"} opts.trigger
 * @param {Object} opts.channels  which channels to use (default: all)
 * @returns {Promise<{status:"sent"|"failed"|"skipped", ...}>}
 */
const autoSendMeetingLink = async (appointmentId, { trigger = "booked", channels = ALL_CHANNELS } = {}) => {
  try {
    const now = new Date();

    // 🔒 Claim: still active, not sent yet (so a repeat call is a no-op —
    // reschedule clears meetingLinkSentAt first) + nobody else on it now
    const appt = await Appointment.findOneAndUpdate(
      {
        _id: appointmentId,
        status: { $in: ACTIVE_STATUSES },
        meetingLinkSentAt: null,
        $or: [{ meetingAutoLockAt: null }, { meetingAutoLockAt: { $lt: new Date(now.getTime() - LOCK_MS) } }],
      },
      { $set: { meetingAutoLockAt: now } },
      { returnDocument: "after" }
    ).select("+meetingAutoAttempts");

    if (!appt) return { status: "skipped", reason: "not_active_or_busy" };

    // ⌛ The slot is already over → nothing to send
    if (slotEndMs(appt) <= now.getTime()) {
      await releaseLock(appt._id);
      return { status: "skipped", reason: "slot_over" };
    }

    let current = appt;

    // 🎥 1) Create the room if there's no link yet
    if (!current.meetingLink) {
      let created;
      try {
        created = await googleMeetService.createMeetingLink({
          summary: `Zealtho Consultation — ${current.patientName || "Patient"}`,
          startTime: current.scheduledAt,
          durationMinutes: durationOf(current),
        });
      } catch (err) {
        const attempts = (current.meetingAutoAttempts || 0) + 1;
        await Appointment.updateOne(
          { _id: current._id },
          {
            $set: {
              meetingAutoLockAt: null,
              meetingAutoAttempts: attempts,
              meetingAutoError: String(err.message || "error").slice(0, 300),
            },
          }
        ).catch(() => {});
        console.log(`[MEETING LINK] auto-create failed (try ${attempts}) for ${current._id}: ${err.message}`);
        if (attempts === 1) await notifyDoctorAutoLinkFailed(current);
        return { status: "failed", error: err.message, attempts };
      }

      // Store it only if the appointment is STILL active and STILL has no
      // link (it may have been cancelled, or the doctor added a link, while
      // Google was working) — otherwise close the room we just made.
      const stored = await Appointment.findOneAndUpdate(
        { _id: current._id, status: { $in: ACTIVE_STATUSES }, meetingLink: { $in: ["", null] } },
        {
          $set: {
            meetingLink: created.meetingLink,
            meetingProvider: "google_meet",
            meetingGeneratedAt: new Date(),
            meetingSpaceName: created.spaceName || null,
            meetingEventId: created.eventId || null,
            meetingAutoError: "",
          },
          $inc: { meetingAutoAttempts: 1 },
        },
        { returnDocument: "after" }
      );
      if (!stored) {
        await googleMeetService.revokeMeeting({ spaceName: created.spaceName, eventId: created.eventId });
        await releaseLock(current._id);
        return { status: "skipped", reason: "changed_meanwhile" };
      }
      current = stored;
    }

    // 📤 2) Mark sent (only if still active and the link didn't change)
    const sent = await Appointment.findOneAndUpdate(
      { _id: current._id, status: { $in: ACTIVE_STATUSES }, meetingLink: current.meetingLink },
      { $set: { meetingLinkSentAt: new Date(), meetingLinkSentBy: "auto", meetingAutoLockAt: null } },
      { returnDocument: "after" }
    );
    if (!sent) {
      await releaseLock(current._id);
      return { status: "skipped", reason: "changed_meanwhile" };
    }

    // 📨 3) Deliver
    const delivery = await deliverMeetingLink(sent, { trigger, channels });
    return { status: "sent", meetingLink: sent.meetingLink, delivery };
  } catch (err) {
    console.error(`[MEETING LINK AUTO ERROR] ${appointmentId}:`, err.message);
    await releaseLock(appointmentId);
    return { status: "failed", error: err.message };
  }
};

/**
 * Booking helper: run the auto flow but don't keep the patient waiting more
 * than `waitMs` — if Google is slow it simply finishes in the background.
 * Returns the latest link fields (or null) so the booking response can show them.
 */
const autoSendAfterBooking = async (appointmentId, { waitMs = 6000 } = {}) => {
  const run = autoSendMeetingLink(appointmentId, { trigger: "booked" });
  await Promise.race([run, new Promise((resolve) => setTimeout(resolve, waitMs))]);
  try {
    return await Appointment.findById(appointmentId)
      .select("meetingLink meetingLinkSentAt meetingLinkSentBy meetingProvider meetingGeneratedAt")
      .lean();
  } catch {
    return null;
  }
};

// ============================================
// 🩺 DOCTOR PRESSED "SEND" (or re-send)
// ============================================
// Returns { error } for the cooldown; otherwise marks sent and delivers to
// the patient in the background (the doctor's screen doesn't wait for email).
const canSendNow = (appt, now = Date.now()) =>
  !appt.meetingLinkSentAt || now - new Date(appt.meetingLinkSentAt).getTime() >= RESEND_COOLDOWN_MS;

const deliverDoctorSend = (appt) => {
  deliverMeetingLink(appt, { trigger: "doctor" }).catch(() => {});
};

// ============================================
// 🔒 CLOSE THE ROOM (cancel / complete / no-show / link replaced)
// ============================================
// Reads the stored Google ids, closes the room, then forgets the ids.
// Fire-and-forget from callers: never throws, never blocks the request.
const closeMeetingRoom = async (appointmentId) => {
  try {
    const appt = await Appointment.findById(appointmentId).select("+meetingSpaceName +meetingEventId").lean();
    if (!appt || (!appt.meetingSpaceName && !appt.meetingEventId)) return { status: "skipped" };

    const r = await googleMeetService.revokeMeeting({
      spaceName: appt.meetingSpaceName,
      eventId: appt.meetingEventId,
    });
    // keep the ids when Google failed, so a later call can try again
    if (r.status !== "failed") {
      await Appointment.updateOne(
        { _id: appointmentId, meetingSpaceName: appt.meetingSpaceName, meetingEventId: appt.meetingEventId },
        { $set: { meetingSpaceName: null, meetingEventId: null } }
      );
    }
    return r;
  } catch (err) {
    console.log("CLOSE MEETING ROOM ERROR:", err.message);
    return { status: "failed", error: err.message };
  }
};

// Close a room by its ids directly (used when the ids were already replaced
// on the appointment, e.g. the doctor regenerated / pasted a new link).
const closeRoomByIds = (spaceName, eventId) => {
  if (!spaceName && !eventId) return;
  googleMeetService.revokeMeeting({ spaceName, eventId }).catch(() => {});
};

// ============================================
// ⏰ CRON — retry links that failed to create
// ============================================
// Only appointments that already went through the auto flow (attempts ≥ 1),
// so old appointments from before this feature are never touched.
const retryPendingMeetingLinks = async () => {
  if (!googleMeetService.hasCredentials()) return 0;
  const now = Date.now();
  const due = await Appointment.find({
    status: { $in: ACTIVE_STATUSES },
    meetingLink: { $in: ["", null] },
    meetingAutoAttempts: { $gte: 1, $lt: MAX_AUTO_ATTEMPTS },
    scheduledAt: { $gt: new Date(now - 3 * 60 * 60 * 1000) }, // exact slot-end check is in autoSendMeetingLink
  })
    .select("_id")
    .sort({ scheduledAt: 1 })
    .limit(50)
    .lean();

  let sent = 0;
  for (const a of due) {
    const r = await autoSendMeetingLink(a._id, { trigger: "booked" });
    if (r.status === "sent") sent += 1;
  }
  return sent;
};

module.exports = {
  autoSendMeetingLink,
  autoSendAfterBooking,
  deliverMeetingLink,
  deliverDoctorSend,
  canSendNow,
  closeMeetingRoom,
  closeRoomByIds,
  retryPendingMeetingLinks,
  hasJoinWindowOpened,
  patientWhatsAppNumber,
  COMPLETE_AFTER_START_MINUTES,
  RESEND_COOLDOWN_MS,
  MAX_AUTO_ATTEMPTS,
};
