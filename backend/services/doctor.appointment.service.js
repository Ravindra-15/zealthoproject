/**
 * DOCTOR MODULE — Appointment Service
 * List doctor's appointments by date, set/send meeting link.
 * All ops scoped to req.doctorId for security.
 */

const Appointment = require("../models/Appointment");
const User = require("../models/User");
const BodyProfile = require("../models/BodyProfile"); // patient 27-point profile
const { PROGRAM_IDS } = require("../utils/bodyProfileDefaults");
const FreeConsultCard = require("../models/FreeConsultCard");
const googleMeetService = require("./googleMeet.service");
const meetingLinkService = require("./meetingLink.service");
const Doctor = require("../models/Doctor");
const Consultation = require("../models/Consultation");
const Notification = require("../models/Notification");
const { reportsByAppointment, earlierReportsForDoctor } = require("./medicalReport.service");
const { caseInfoFor, caseHistoryFor, notifyFollowUpAvailable } = require("./patientCase.service");
const AvailabilityTemplate = require("../models/AvailabilityTemplate");
const { checkAndFlagDoctor } = require("./doctorFlag.service");
const { MAX_RESCHEDULE_COUNT } = require("../utils/reschedulePolicy");
const TimeOff = require("../models/TimeOff");
const {
  SLOT_DURATION_MINUTES,
  generateSlotStartTimes,
} = require("../utils/availabilityConstants");
const {
  buildZonedSlotDate,
  getZonedHHMM,
  getZonedDayOfWeek,
  getZonedDateStr,
  formatInZone,
  DEFAULT_TIMEZONE,
} = require("../utils/timezone");

// ============================================
// 🔒 HELPER — patient phone stays private from doctors
// Only stars + the last 2 digits leave the server (same length, so the
// doctor UI's mask still lines up). Works on lean docs only — never saved.
// ============================================
const maskPatientPhone = (appointment) => {
  const user = appointment?.user;
  if (user && typeof user === "object" && user.phone) {
    const digits = String(user.phone);
    user.phone = "*".repeat(Math.max(digits.length - 2, 0)) + digits.slice(-2);
  }
  return appointment;
};

// ============================================
// 🗓️ HELPER — day bounds for a YYYY-MM-DD, in `timezone`
// (this doctor's own local midnight to midnight, not a fixed UTC slice)
// ============================================
const getDayBounds = (dateStr, timezone = DEFAULT_TIMEZONE) => {
  const start = buildZonedSlotDate(dateStr, "00:00", timezone);
  const nextDateStr = (() => {
    const d = new Date(`${dateStr}T12:00:00.000Z`); // noon avoids any DST edge on the date math itself
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().split("T")[0];
  })();
  const end = buildZonedSlotDate(nextDateStr, "00:00", timezone);
  return { start, end };
};

// ============================================
// 🗓️ TODAY AS YYYY-MM-DD, in `timezone`
// ============================================
const todayIso = (timezone = DEFAULT_TIMEZONE) => getZonedDateStr(new Date(), timezone);

// ============================================
// 📋 LIST APPOINTMENTS BY DATE
// ============================================
// 🗒️ For each appointment: this doctor's notes from the same patient's
// earlier completed consultations (newest first). Other doctors' notes are
// never included.
const earlierNotesForDoctor = async (doctorId, appointments) => {
  const userIds = [
    ...new Set(
      (appointments || [])
        .map((a) => String(a.user?._id || a.user || ""))
        .filter(Boolean)
    ),
  ];
  if (!userIds.length) return {};

  const visits = await Appointment.find({
    doctor: doctorId,
    user: { $in: userIds },
    status: "completed",
    doctorNotes: { $nin: ["", null] },
  })
    .select("user scheduledAt doctorNotes doctorNotesUpdatedAt")
    .sort({ scheduledAt: -1 })
    .lean();

  const map = {};
  for (const a of appointments) {
    const userId = String(a.user?._id || a.user || "");
    map[String(a._id)] = visits
      .filter(
        (v) =>
          String(v.user) === userId &&
          new Date(v.scheduledAt) < new Date(a.scheduledAt)
      )
      .map((v) => ({
        appointmentId: v._id,
        scheduledAt: v.scheduledAt,
        doctorNotes: v.doctorNotes,
        doctorNotesUpdatedAt: v.doctorNotesUpdatedAt,
      }));
  }
  return map;
};

const listByDate = async (doctorId, dateStr) => {
  const doctorDoc = await Doctor.findById(doctorId).select("timezone").lean();
  const doctorTimezone = doctorDoc?.timezone || DEFAULT_TIMEZONE;

  const date = dateStr || todayIso(doctorTimezone);
  const { start, end } = getDayBounds(date, doctorTimezone);

  const appointments = await Appointment.find({
    doctor: doctorId,
    scheduledAt: { $gte: start, $lt: end },
    status: { $in: ["pending", "confirmed", "completed"] },
  })
    .select("+doctorNotes +doctorNotesUpdatedAt") // 🗒️ private — doctor only
    .populate(
      "user",
      "fullName nickName phone countryCode profilePhoto updatedAt"
    )
    .sort({ scheduledAt: 1 })
    .lean();

  // 📄 patient-uploaded reports (list never includes cancelled appointments)
  const reportMap = await reportsByAppointment(appointments.map((a) => a._id));
  for (const a of appointments) a.reports = reportMap[String(a._id)] || [];

  // 📚 the same patient's reports from earlier appointments with this doctor
  const earlierMap = await earlierReportsForDoctor(doctorId, appointments);
  for (const a of appointments) a.earlierReports = earlierMap[String(a._id)] || [];

  // 🗒️ this doctor's own notes from the patient's earlier consultations
  const notesMap = await earlierNotesForDoctor(doctorId, appointments);
  for (const a of appointments) a.earlierNotes = notesMap[String(a._id)] || [];

  // 🗂️ case badge + the case's earlier visits (any doctor) for follow-ups
  const [caseMap, historyMap] = await Promise.all([caseInfoFor(appointments), caseHistoryFor(appointments)]);
  for (const a of appointments) {
    a.caseInfo = caseMap[String(a._id)] || null;
    a.caseHistory = historyMap[String(a._id)] || null;
  }
  appointments.forEach(maskPatientPhone);

  return { date, appointments };
};

// ============================================
// 🔗 SET MEETING LINK
// ============================================
const setMeetingLink = async (doctorId, appointmentId, meetingLink) => {
  const appointment = await Appointment.findOne({
    _id: appointmentId,
    doctor: doctorId,
  }).select("+meetingSpaceName +meetingEventId");

  if (!appointment) return null;

  // 🛡️ Don't allow editing finalized appointments
  if (["cancelled", "completed", "no_show"].includes(appointment.status)) {
    return {
      error: `Cannot edit a ${appointment.status} appointment`,
    };
  }

  // 🔒 A different link replaces the old one → close the old auto room
  let oldRoom = null;
  if (meetingLink !== appointment.meetingLink) {
    oldRoom = { spaceName: appointment.meetingSpaceName, eventId: appointment.meetingEventId };
    appointment.meetingProvider = "manual";
    appointment.meetingGeneratedAt = null;
    appointment.meetingSpaceName = null;
    appointment.meetingEventId = null;
  }

  appointment.meetingLink = meetingLink;
  // Reset sent flag if doctor changes the link after sending
  appointment.meetingLinkSentAt = null;
  appointment.meetingLinkSentBy = null;
  await appointment.save();
  if (oldRoom) meetingLinkService.closeRoomByIds(oldRoom.spaceName, oldRoom.eventId);

  const populatedAppointment = await Appointment.findById(
  appointment._id
)
  .populate(
    "user",
    "fullName nickName phone countryCode profilePhoto updatedAt"
  )
  .lean();

return { appointment: maskPatientPhone(populatedAppointment) };
};

// ============================================
// 🎥 GENERATE GOOGLE MEET LINK (auto)
// ============================================
const generateMeetingLink = async (doctorId, appointmentId) => {
  const appointment = await Appointment.findOne({
    _id: appointmentId,
    doctor: doctorId,
  }).select("+meetingSpaceName +meetingEventId");

  if (!appointment) return null;

  // 🛡️ Don't allow generating for finalized appointments
  if (["cancelled", "completed", "no_show"].includes(appointment.status)) {
    return { error: `Cannot generate a link for a ${appointment.status} appointment` };
  }

  // 🎥 Create the Meet link via Google Calendar API
  let result;
  try {
    result = await googleMeetService.createMeetingLink({
      summary: `Zealtho Consultation — ${appointment.patientName}`,
      startTime: appointment.scheduledAt,
      durationMinutes: appointment.durationMinutes || 30,
    });
  } catch (err) {
    console.log("GOOGLE MEET GENERATE ERROR:", err.message);
    return { error: "Failed to generate meeting link. Please try again." };
  }

  // 🔒 the previous room (auto or earlier Generate) is closed once replaced
  const oldRoom = { spaceName: appointment.meetingSpaceName, eventId: appointment.meetingEventId };

  appointment.meetingLink = result.meetingLink;
  appointment.meetingProvider = "google_meet";
  appointment.meetingGeneratedAt = new Date();
  appointment.meetingSpaceName = result.spaceName || null;
  appointment.meetingEventId = result.eventId || null;
  // New link → not sent yet (doctor still clicks Send to Patient)
  appointment.meetingLinkSentAt = null;
  appointment.meetingLinkSentBy = null;
  try {
    await appointment.save();
  } catch (err) {
    // couldn't store it → don't leave an orphan room open
    meetingLinkService.closeRoomByIds(result.spaceName, result.eventId);
    throw err;
  }
  meetingLinkService.closeRoomByIds(oldRoom.spaceName, oldRoom.eventId);

  const populatedAppointment = await Appointment.findById(appointment._id)
    .populate("user", "fullName nickName phone countryCode profilePhoto updatedAt")
    .lean();

  return { appointment: maskPatientPhone(populatedAppointment) };
};

// ============================================
// 📤 MARK MEETING LINK AS SENT
// ============================================
const markMeetingLinkSent = async (doctorId, appointmentId) => {
  const appointment = await Appointment.findOne({
    _id: appointmentId,
    doctor: doctorId,
  });

  if (!appointment) return null;

  if (!appointment.meetingLink) {
    return { error: "Add a meeting link before sending" };
  }

  if (["cancelled", "completed", "no_show"].includes(appointment.status)) {
    return { error: `Cannot send link for a ${appointment.status} appointment` };
  }

  // ⏱️ No spamming the patient: one send per minute
  if (!meetingLinkService.canSendNow(appointment)) {
    return { error: "The link was just sent. Please wait a minute before sending it again." };
  }

  appointment.meetingLinkSentAt = new Date();
  appointment.meetingLinkSentBy = "doctor";
  await appointment.save();

  // 📨 patient gets it in-app + email + WhatsApp (in the background)
  meetingLinkService.deliverDoctorSend(appointment);

  const populatedAppointment = await Appointment.findById(
  appointment._id
)
  .populate(
    "user",
    "fullName nickName phone countryCode profilePhoto updatedAt"
  )
  .lean();

return { appointment: maskPatientPhone(populatedAppointment) };
};

// ============================================
// ❌ CANCEL BY DOCTOR (reason required → user gets free credit)
// ============================================
const cancelByDoctor = async (doctorId, appointmentId, reason) => {
  if (!reason || !reason.trim()) {
    return { error: { status: 400, message: "Cancellation reason is required" } };
  }

  const appointment = await Appointment.findOne({
    _id: appointmentId,
    doctor: doctorId,
  });

  if (!appointment) return { error: { status: 404, message: "Appointment not found" } };

  if (["cancelled", "completed", "no_show"].includes(appointment.status)) {
    return { error: { status: 400, message: `Cannot cancel a ${appointment.status} appointment` } };
  }

  appointment.status = "cancelled";
  appointment.cancelledBy = "doctor";
  appointment.cancelledReason = reason.trim();
  appointment.cancelledAt = new Date();
  // 🔒 the link dies with the appointment
  appointment.meetingLink = "";
  appointment.meetingLinkSentAt = null;
  appointment.meetingLinkSentBy = null;
  await appointment.save();
  meetingLinkService.closeMeetingRoom(appointment._id);

  // 🎁 sync linked free-consult card → cancelled
  if (appointment.paidWithPlanCredit) {
    try {
      await FreeConsultCard.updateOne(
        { appointment: appointment._id },
        { $set: { status: "cancelled" } }
      );
    } catch (err) {
      console.log("CARD CANCEL SYNC ERROR (doctor):", err.message);
    }
  }

  // 🎁 Give user one free appointment credit
  try {
    await User.findByIdAndUpdate(appointment.user, {
      $inc: { freeAppointmentCredits: 1 },
    });
  } catch (err) {
    console.log("FREE CREDIT GRANT ERROR:", err);
  }

  // 🔔 Notify user with reason (rendered in the PATIENT's own zone)
  try {
    const patientForZone = await User.findById(appointment.user).select("timezone").lean();
    await Notification.create({
      userId: appointment.user,
      userType: "customer",
      type: "appointment_cancelled",
      title: "Appointment Cancelled by Doctor",
      body: `Your appointment with Dr. ${appointment.doctorName} on ${formatInZone(appointment.scheduledAt, patientForZone?.timezone || DEFAULT_TIMEZONE)} was cancelled. Reason: ${reason.trim()}. You have received 1 free appointment credit.`,
      metadata: { appointmentId: appointment._id, reason: reason.trim() },
    });
  } catch (err) { }

  // 🚩 Check whether this cancellation tips the doctor over the flagging
  // threshold — never lets a flagging bug block the cancellation itself.
  await checkAndFlagDoctor(doctorId);

  return { appointment };
};

// ============================================
// 🛡️ HELPER — is a slot free, EXCLUDING one appointment (for reschedule)
// ============================================
const isSlotFreeForReschedule = async ({ doctorId, slotStart, slotEnd, dayOfWeek, excludeAppointmentId, timezone = DEFAULT_TIMEZONE }) => {
  // 1. Doctor must be open for this slot in their template
  const template = await AvailabilityTemplate.findOne({ doctor: doctorId }).lean();
  if (!template) return false;

  const dayConfig = template.weekly?.find((d) => d.dayOfWeek === dayOfWeek);
  if (!dayConfig) return false;

  // 🌍 Recover the "HH:MM" this instant represents in the DOCTOR's own zone.
  const slotKey = getZonedHHMM(slotStart, timezone);
  if (!dayConfig.slots.includes(slotKey)) return false;

  // 2. No time-off overlap
  const blocked = await TimeOff.findOne({
    doctor: doctorId,
    startsAt: { $lt: slotEnd },
    endsAt: { $gt: slotStart },
  }).lean();
  if (blocked) return false;

  // 3. No OTHER booking overlap (exclude the appointment being rescheduled)
  const taken = await Appointment.findOne({
    _id: { $ne: excludeAppointmentId },
    doctor: doctorId,
    status: { $in: ["pending", "confirmed", "completed"] },
    scheduledAt: { $lt: slotEnd },
    $expr: {
      $gt: [
        { $add: ["$scheduledAt", { $multiply: ["$durationMinutes", 60 * 1000] }] },
        slotStart,
      ],
    },
  }).lean();
  if (taken) return false;

  return true;
};

// ============================================
// 🔁 RESCHEDULE BY DOCTOR (max once, money untouched)
// ============================================
const rescheduleByDoctor = async (doctorId, appointmentId, scheduledAt, reason) => {
  const cleanReason = (reason || "").trim();
  if (!cleanReason) {
    return { error: { status: 400, message: "Reschedule reason is required" } };
  }

  const appointment = await Appointment.findOne({
    _id: appointmentId,
    doctor: doctorId,
  });

  if (!appointment) return { error: { status: 404, message: "Appointment not found" } };

  if (!["pending", "confirmed"].includes(appointment.status)) {
    return { error: { status: 400, message: `Cannot reschedule a ${appointment.status} appointment` } };
  }

  if ((appointment.rescheduleCount || 0) >= MAX_RESCHEDULE_COUNT) {
    return {
      error: {
        status: 400,
        message: `This appointment has already been rescheduled the maximum of ${MAX_RESCHEDULE_COUNT} times.`,
      },
    };
  }

  // 🌍 This doctor's own zone governs slot alignment, day-of-week matching,
  // and how times read in notifications.
  const doctorDoc = await Doctor.findById(doctorId).select("fullName personalEmail timezone").lean();
  const doctorTimezone = doctorDoc?.timezone || DEFAULT_TIMEZONE;

  // Validate new slot timing
  const slotStart = new Date(scheduledAt);
  if (isNaN(slotStart.getTime())) {
    return { error: { status: 400, message: "Invalid scheduledAt" } };
  }

  const validSlots = generateSlotStartTimes();
  const slotKey = getZonedHHMM(slotStart, doctorTimezone);
  if (!validSlots.includes(slotKey)) {
    return { error: { status: 400, message: `Slot must align to ${SLOT_DURATION_MINUTES}-min grid` } };
  }

  if (slotStart < new Date()) {
    return { error: { status: 400, message: "Cannot reschedule to a past slot" } };
  }

  // No-op guard: same time
  if (new Date(appointment.scheduledAt).getTime() === slotStart.getTime()) {
    return { error: { status: 400, message: "Please pick a different time slot" } };
  }

  const slotEnd = new Date(slotStart.getTime() + SLOT_DURATION_MINUTES * 60000);
  const dayOfWeek = getZonedDayOfWeek(slotStart, doctorTimezone);

  const free = await isSlotFreeForReschedule({
    doctorId: appointment.doctor,
    slotStart,
    slotEnd,
    dayOfWeek,
    excludeAppointmentId: appointment._id,
    timezone: doctorTimezone,
  });
  if (!free) {
    return { error: { status: 409, message: "This slot is no longer available. Please pick another." } };
  }

  const oldTime = appointment.scheduledAt;

  // 🔄 Apply reschedule (money untouched)
  appointment.scheduledAt = slotStart;
  appointment.rescheduleCount = (appointment.rescheduleCount || 0) + 1;
  appointment.rescheduleReason = cleanReason;
  appointment.rescheduledBy = "doctor";
  appointment.rescheduledAt = new Date();
  // time changed → reset reminders + meeting-link-sent so they re-trigger for new time
  appointment.reminded24hAt = null;
  appointment.reminded1hAt = null;
  appointment.meetingLinkSentAt = null;
  await appointment.save();

  // 🎥 Same doctor + patient → same link, re-sent for the new time (created
  // now if it was missing). The emails below carry the link, so the auto
  // flow only adds WhatsApp.
  await meetingLinkService.autoSendMeetingLink(appointment._id, {
    trigger: "rescheduled",
    channels: { inApp: false, email: false, whatsapp: true },
  });
  const linkNow = await Appointment.findById(appointment._id).select("meetingLink meetingLinkSentAt").lean();
  const linkForEmail = linkNow?.meetingLinkSentAt ? linkNow.meetingLink : "";

  // 📧 Fetch patient once — reused for both the in-app notification and
  // the email, so both render the times in the PATIENT's own zone.
  const patientDoc = await User.findById(appointment.user).select("fullName nickName email timezone").lean();
  const patientTimezone = patientDoc?.timezone || DEFAULT_TIMEZONE;

  // 🔔 In-app notify patient
  try {
    await Notification.create({
      userId: appointment.user,
      userType: "customer",
      type: "appointment_rescheduled",
      title: "Appointment Rescheduled by Doctor",
      body: `Dr. ${appointment.doctorName} rescheduled your appointment from ${formatInZone(oldTime, patientTimezone)} to ${formatInZone(slotStart, patientTimezone)}. Reason: ${cleanReason}`,
      metadata: { appointmentId: appointment._id, reason: cleanReason },
    });
  } catch (err) { }

  // 🔔 In-app notify the doctor too — confirms their own reschedule went
  // through, rendered in their own zone.
  try {
    await Notification.create({
      userId: doctorId,
      userType: "doctor",
      type: "appointment_rescheduled",
      title: "Appointment Rescheduled",
      body: `You rescheduled ${appointment.patientName}'s appointment to ${formatInZone(slotStart, doctorTimezone)}.`,
      metadata: { appointmentId: appointment._id, patientId: appointment.user },
    });
  } catch (err) { }

  // 📧 Email patient + doctor
  try {
    const emailService = require("./email.service");
    if (patientDoc?.email) {
      await emailService.sendRescheduleNotification({
        to: patientDoc.email,
        recipientName: patientDoc.fullName || patientDoc.nickName || "there",
        otherPartyName: `Dr. ${appointment.doctorName}`,
        oldTime,
        newTime: slotStart,
        reason: cleanReason,
        rescheduledByLabel: "doctor",
        isDoctor: false,
        timezone: patientTimezone,
        meetingLink: linkForEmail,
        durationMinutes: appointment.durationMinutes,
      });
    }
    // 📧 doctors have no login email field — their mail goes to personalEmail
    if (doctorDoc?.personalEmail) {
      await emailService.sendRescheduleNotification({
        to: doctorDoc.personalEmail,
        recipientName: doctorDoc.fullName || "Doctor",
        otherPartyName: appointment.patientName || "your patient",
        oldTime,
        newTime: slotStart,
        reason: cleanReason,
        rescheduledByLabel: "you",
        isDoctor: true,
        timezone: doctorTimezone,
        meetingLink: linkForEmail,
        durationMinutes: appointment.durationMinutes,
      });
    }
  } catch (err) {
    console.log("RESCHEDULE EMAIL ERROR:", err);
  }

  const populatedAppointment = await Appointment.findById(appointment._id)
    .populate("user", "fullName nickName phone countryCode profilePhoto updatedAt")
    .lean();

  return { appointment: maskPatientPhone(populatedAppointment) };
};

// ============================================
// ✅ MARK COMPLETE BY DOCTOR (creates Consultation → revenue)
// ============================================
const markCompleteByDoctor = async (doctorId, appointmentId) => {
  const appointment = await Appointment.findOne({
    _id: appointmentId,
    doctor: doctorId,
  });

  if (!appointment) return { error: { status: 404, message: "Appointment not found" } };

  if (appointment.status === "completed") {
    return { error: { status: 400, message: "Already marked complete" } };
  }
  if (["cancelled", "no_show"].includes(appointment.status)) {
    return { error: { status: 400, message: `Cannot complete a ${appointment.status} appointment` } };
  }

  // if (new Date(appointment.scheduledAt) > new Date()) {
  //   return { error: { status: 400, message: "Cannot mark complete before scheduled time" } };
  // }

  if (!appointment.meetingLinkSentAt) {
    return { error: { status: 400, message: "Meeting hasn't started yet" } };
  }
  // ⏰ the link now goes out at booking — completion opens 5 min after the start
  if (!meetingLinkService.hasJoinWindowOpened(appointment)) {
    return { error: { status: 400, message: "You can mark it complete 5 minutes after the meeting starts." } };
  }

  appointment.status = "completed";
  appointment.completedBy = "doctor";
  appointment.completedAt = new Date();
  await appointment.save();
  meetingLinkService.closeMeetingRoom(appointment._id);

  // 🎁 sync linked free-consult card → completed
  if (appointment.paidWithPlanCredit) {
    try {
      await FreeConsultCard.updateOne(
        { appointment: appointment._id },
        { $set: { status: "completed" } }
      );
    } catch (err) {
      console.log("CARD COMPLETE SYNC ERROR (doctor):", err.message);
    }
  }

  // 💰 Create Consultation → revenue counted
  try {
    await Consultation.create({
      user: appointment.user,
      doctor: appointment.doctor,
      doctorName: appointment.doctorName,
      durationMinutes: appointment.durationMinutes,
      consultedAt: appointment.scheduledAt,
      fee: appointment.fee,
      status: "completed",
      paymentStatus: appointment.paymentStatus,
      paidAt: appointment.createdAt,
      programSource: appointment.platform || "zealtho",
      notes: appointment.notes,
    });
  } catch (err) {
    console.log("CONSULTATION CREATE ERROR:", err);
  }

  // 🔔 Notify user
  try {
    await Notification.create({
      userId: appointment.user,
      userType: "customer",
      type: "general",
      title: "Consultation Completed",
      body: `Your consultation with Dr. ${appointment.doctorName} has been marked as completed.`,
      metadata: { appointmentId: appointment._id },
    });
  } catch (err) { }

  // 🔔 "you can book a follow-up for Case N" (best-effort)
  await notifyFollowUpAvailable(appointment._id);

  return { appointment };
};

// ============================================
// 🧬 GET PATIENT BODY PROFILE (scoped to doctor)
// ============================================
// Doctor can only view profile of a patient who has an appointment with them
const getPatientBodyProfile = async (doctorId, appointmentId) => {
  // verify this appointment belongs to this doctor
  const appointment = await Appointment.findOne({
    _id: appointmentId,
    doctor: doctorId,
  })
    .select("user platform")
    .lean();

  if (!appointment) return null;

  // fetch that patient's body profile (null if not created yet)
  const profile = await BodyProfile.findOne({ user: appointment.user }).lean();
  // programId → the doctor sees the points of the program this booking came from
  const programId = PROGRAM_IDS.includes(appointment.platform) ? appointment.platform : "zealtho";
  return { profile: profile || null, programId };
};

// ============================================
// 💊 SET PRESCRIPTION (editable anytime — before/after consult)
// ============================================
const setPrescription = async (doctorId, appointmentId, prescription) => {
  const appointment = await Appointment.findOne({
    _id: appointmentId,
    doctor: doctorId,
  });

  if (!appointment) return null;

  // 🛡️ Block editing only for cancelled/no_show (completed is allowed — doctor may add Rx after consult)
  if (["cancelled", "no_show"].includes(appointment.status)) {
    return { error: `Cannot add prescription to a ${appointment.status} appointment` };
  }

  appointment.prescription = prescription;
  // Reset sent flag if doctor edits prescription after sending
  appointment.prescriptionSentAt = null;
  await appointment.save();

  const populatedAppointment = await Appointment.findById(appointment._id)
    .populate("user", "fullName nickName phone countryCode profilePhoto updatedAt")
    .lean();

  return { appointment: maskPatientPhone(populatedAppointment) };
};

// ============================================
// 📤 MARK PRESCRIPTION AS SENT
// ============================================
const markPrescriptionSent = async (doctorId, appointmentId) => {
  const appointment = await Appointment.findOne({
    _id: appointmentId,
    doctor: doctorId,
  });

  if (!appointment) return null;

  if (!appointment.prescription) {
    return { error: "Add a prescription before sending" };
  }

  if (["cancelled", "no_show"].includes(appointment.status)) {
    return { error: `Cannot send prescription for a ${appointment.status} appointment` };
  }

  appointment.prescriptionSentAt = new Date();
  await appointment.save();

  // 🔔 Notify patient prescription is available
  try {
    await Notification.create({
      userId: appointment.user,
      userType: "customer",
      type: "general",
      title: "Prescription Available",
      body: `Dr. ${appointment.doctorName} has shared a prescription for your consultation.`,
      metadata: { appointmentId: appointment._id },
    });
  } catch (err) {
    console.log("PRESCRIPTION NOTIFICATION ERROR:", err);
  }

  const populatedAppointment = await Appointment.findById(appointment._id)
    .populate("user", "fullName nickName phone countryCode profilePhoto updatedAt")
    .lean();

  return { appointment: maskPatientPhone(populatedAppointment) };
};

// ============================================
// 🗒️ SET DOCTOR NOTES (private — only after the consultation is complete)
// ============================================
// Empty text clears the notes.
const setDoctorNotes = async (doctorId, appointmentId, doctorNotes) => {
  const appointment = await Appointment.findOne({
    _id: appointmentId,
    doctor: doctorId,
  })
    .select("status")
    .lean();

  if (!appointment) return null;

  if (appointment.status !== "completed") {
    return { error: "You can add notes once the consultation is marked complete" };
  }

  const updated = await Appointment.findOneAndUpdate(
    { _id: appointmentId, doctor: doctorId },
    {
      $set: {
        doctorNotes,
        doctorNotesUpdatedAt: doctorNotes ? new Date() : null,
      },
    },
    { new: true, runValidators: true }
  )
    .select("+doctorNotes +doctorNotesUpdatedAt")
    .populate("user", "fullName nickName phone countryCode profilePhoto updatedAt")
    .lean();

  if (!updated) return null;
  return { appointment: maskPatientPhone(updated) };
};


// ============================================
// 🚫 MARK NO SHOW BY DOCTOR (patient didn't join)
// ============================================
// Allowed only on the doctor's own booked appointment, once 15 minutes
// of the slot have passed. No refund, no Consultation record (not revenue);
// a plan free-consult card used for it counts as used.
const NO_SHOW_GRACE_MINUTES = 15;

const markNoShowByDoctor = async (doctorId, appointmentId) => {
  const appointment = await Appointment.findOne({
    _id: appointmentId,
    doctor: doctorId,
  });

  if (!appointment) return { error: { status: 404, message: "Appointment not found" } };

  if (!["pending", "confirmed"].includes(appointment.status)) {
    return { error: { status: 400, message: `Cannot mark a ${appointment.status.replace("_", " ")} appointment as No Show` } };
  }

  const allowedFrom = new Date(appointment.scheduledAt).getTime() + NO_SHOW_GRACE_MINUTES * 60 * 1000;
  if (Date.now() < allowedFrom) {
    return {
      error: {
        status: 400,
        message: `You can mark No Show ${NO_SHOW_GRACE_MINUTES} minutes after the appointment starts`,
      },
    };
  }

  appointment.status = "no_show";
  await appointment.save();
  meetingLinkService.closeMeetingRoom(appointment._id);

  // 🎁 a plan free-consult card used for this booking is consumed
  if (appointment.paidWithPlanCredit) {
    try {
      await FreeConsultCard.updateOne(
        { appointment: appointment._id },
        { $set: { status: "completed" } }
      );
    } catch (err) {
      console.log("CARD NO-SHOW SYNC ERROR (doctor):", err.message);
    }
  }

  // 🔔 Let the patient know
  try {
    const patient = await User.findById(appointment.user).select("timezone").lean();
    await Notification.create({
      userId: appointment.user,
      userType: "customer",
      type: "general",
      title: "Missed Appointment",
      body: `You were marked as not attending your consultation with ${appointment.doctorName || "your doctor"} on ${formatInZone(appointment.scheduledAt, patient?.timezone || DEFAULT_TIMEZONE)}. Please book a new slot if you still need a consultation.`,
      metadata: { appointmentId: appointment._id, doctorId: appointment.doctor },
    });
  } catch (err) {
    console.log("NO-SHOW NOTIFICATION ERROR:", err.message);
  }

  const populatedAppointment = await Appointment.findById(appointment._id)
    .populate("user", "fullName nickName phone countryCode profilePhoto updatedAt")
    .lean();

  return { appointment: maskPatientPhone(populatedAppointment) };
};

module.exports = {
  markNoShowByDoctor,
  listByDate,
  setMeetingLink,
  generateMeetingLink,
  markMeetingLinkSent,
  cancelByDoctor,
  rescheduleByDoctor,
  markCompleteByDoctor,
  getPatientBodyProfile,
  setPrescription,
  markPrescriptionSent,
  setDoctorNotes,
};