/**
 * ============================================================
 * APPOINTMENT AUTO-COMPLETE — nobody pressed "Mark Complete"
 * ============================================================
 * Runs from the 15-min reminder cron. An appointment is completed
 * automatically when ALL of these are true:
 *   • it's still pending/confirmed (not cancelled / completed / no-show)
 *   • its meeting link was sent (otherwise the call could not have happened)
 *   • its end time (start + duration) passed AUTO_COMPLETE_AFTER_END_MINUTES
 *     ago — the gap leaves the doctor time to mark No Show instead
 *   • it went through the new link flow (meetingLinkSentBy is set), so old
 *     appointments from before this feature are never touched
 * A reschedule moves scheduledAt, so the clock simply follows the new time.
 *
 * Does exactly what a manual "Mark Complete" does: free-consult card →
 * completed, Consultation record (revenue), patient + doctor notified,
 * follow-up note, meeting room closed. Each one is claimed atomically, so a
 * patient/doctor click at the same moment can't complete it twice.
 * Never throws.
 * ============================================================
 */

const Appointment = require("../models/Appointment");
const FreeConsultCard = require("../models/FreeConsultCard");
const Consultation = require("../models/Consultation");
const Notification = require("../models/Notification");
const { notifyFollowUpAvailable } = require("./patientCase.service");
const { closeMeetingRoom } = require("./meetingLink.service");

const AUTO_COMPLETE_AFTER_END_MINUTES = 60;
const DEFAULT_DURATION_MINUTES = 30;
const BATCH = 200;

const autoCompleteFinishedAppointments = async () => {
  const cutoff = new Date(Date.now() - AUTO_COMPLETE_AFTER_END_MINUTES * 60 * 1000);
  const endExpr = {
    $add: [
      "$scheduledAt",
      { $multiply: [{ $ifNull: ["$durationMinutes", DEFAULT_DURATION_MINUTES] }, 60 * 1000] },
    ],
  };

  let due = [];
  try {
    due = await Appointment.find({
      status: { $in: ["pending", "confirmed"] },
      meetingLinkSentAt: { $ne: null },
      meetingLinkSentBy: { $in: ["auto", "doctor"] },
      scheduledAt: { $lte: cutoff }, // coarse (uses the index); exact end check below
      $expr: { $lte: [endExpr, cutoff] },
    })
      .select("_id")
      .sort({ scheduledAt: 1 })
      .limit(BATCH)
      .lean();
  } catch (err) {
    console.error("[AUTO COMPLETE QUERY ERROR]:", err.message);
    return 0;
  }

  let done = 0;
  for (const { _id } of due) {
    try {
      // 🔒 claim — only if still open (a click or another run may have won)
      const appt = await Appointment.findOneAndUpdate(
        { _id, status: { $in: ["pending", "confirmed"] }, meetingLinkSentAt: { $ne: null } },
        { $set: { status: "completed", completedBy: "auto", completedAt: new Date() } },
        { returnDocument: "after" }
      ).lean();
      if (!appt) continue;
      done += 1;

      // 🎁 plan free-consult card → completed
      if (appt.paidWithPlanCredit) {
        await FreeConsultCard.updateOne({ appointment: appt._id }, { $set: { status: "completed" } }).catch((err) =>
          console.log("AUTO COMPLETE CARD SYNC ERROR:", err.message)
        );
      }

      // 💰 Consultation → revenue counted (same fields as a manual complete)
      await Consultation.create({
        user: appt.user,
        doctor: appt.doctor,
        doctorName: appt.doctorName,
        durationMinutes: appt.durationMinutes,
        consultedAt: appt.scheduledAt,
        fee: appt.fee,
        status: "completed",
        paymentStatus: appt.paymentStatus,
        paidAt: appt.createdAt,
        programSource: appt.platform || "zealtho",
        notes: appt.notes,
      }).catch((err) => console.log("AUTO COMPLETE CONSULTATION ERROR:", err.message));

      // 🔔 both sides
      await Notification.insertMany([
        {
          userId: appt.user,
          userType: "customer",
          type: "general",
          title: "Consultation Completed",
          body: `Your consultation with ${appt.doctorName || "your doctor"} has been marked as completed.`,
          metadata: { appointmentId: appt._id },
        },
        {
          userId: appt.doctor,
          userType: "doctor",
          type: "general",
          title: "Consultation Completed Automatically",
          body: `Your consultation with ${appt.patientName || "your patient"} was marked complete automatically because its time ended.`,
          metadata: { appointmentId: appt._id, patientId: appt.user },
        },
      ]).catch((err) => console.log("AUTO COMPLETE NOTIFY ERROR:", err.message));

      // 🗂️ "you can book a follow-up for Case N" + 🔒 close the room
      await notifyFollowUpAvailable(appt._id);
      closeMeetingRoom(appt._id);
    } catch (err) {
      console.error(`[AUTO COMPLETE ERROR] ${_id}:`, err.message);
    }
  }
  return done;
};

module.exports = { autoCompleteFinishedAppointments, AUTO_COMPLETE_AFTER_END_MINUTES };
