/**
 * DOCTOR MODULE — Appointment Card (expandable)
 * Collapsed: patient + time + program + status. Click to expand.
 * Expanded: meeting link, problem note, body profile, complete/cancel actions.
 */

import React, { useState, useMemo, useEffect } from "react";
import ReactQuill from "react-quill-new";
import "react-quill-new/dist/quill.snow.css";
import {
  Link as LinkIcon,
  Clock,
  Loader2,
  Send,
  Video,
  X,
  CheckCircle,
  UserX,
  ChevronDown,
  HeartPulse,
  Pill,
} from "lucide-react";

import toast from "react-hot-toast";
import { buildUserPhotoUrl } from "../../../../services/customerProfileService";
import { formatUtcTime24h } from "../../../../utils/time";
import {
  setMeetingLink,
  generateMeetingLink,
  sendMeetingLink,
  cancelDoctorAppointment,
  rescheduleDoctorAppointment,
  markAppointmentComplete,
  markAppointmentNoShow,
  fetchPatientBodyProfile,
  setPrescription,
  sendPrescription,
} from "../../../../services/doctorAppointmentService";

import CancelReasonModal from "./CancelReasonModal";
import PatientReports from "./PatientReports";
import CaseHistory from "./CaseHistory";
import CaseChip from "../../../../components/customer/Cases/CaseChip";
import DoctorNotes from "./DoctorNotes";
import RescheduleModal from "./RescheduleModal";
import Modal from "../../../../components/common/Modal";
import BodyProfileView from "../../../../components/common/BodyProfileView";
import ClampedRx from "../../../../components/common/ClampedRx";

// ============================================
// 🛠️ HELPERS
// ============================================
// Masks a phone number, showing only the last 2 digits
const maskPhone = (phone, dialCode = "+91") => {
  if (!phone || phone.length < 4) return phone || "—";
  return `${dialCode} ${"*".repeat(phone.length - 2)}${phone.slice(-2)}`;
};

// Builds avatar initials from a name
const getInitials = (name) => {
  if (!name) return "P";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

// Maps appointment status → pill styles + label
const statusPill = (status) => {
  switch (status) {
    case "confirmed":
      return {
        cls: "bg-yellow-100 text-yellow-700 border-yellow-100",
        label: "Booked",
      };
    case "completed":
      return {
        cls: "bg-green-100 text-green-700 border-green-100",
        label: "Finished",
      };
    case "cancelled":
      return {
        cls: "bg-red-100 text-red-700 border-red-100",
        label: "Cancelled",
      };
    case "no_show":
      return {
        cls: "bg-gray-100 text-gray-700 border-gray-200",
        label: "No Show",
      };
    default:
      return {
        cls: "bg-amber-50 text-amber-700 border-amber-100",
        label: "Pending",
      };
  }
};

// ============================================
// 📋 COMPONENT
// ============================================
const AppointmentCard = ({ appointment, onUpdated }) => {
  const {
    _id,
    user,
    patientName,
    scheduledAt,
    meetingLink,
    meetingLinkSentAt,
    meetingLinkSentBy, // "auto" (sent right after booking) | "doctor"
    notes, // patient's described problem (set at booking)
    prescription, // doctor's prescription text
    prescriptionSentAt, // when prescription was sent to patient
  } = appointment;

  const displayName =
    user?.nickName || user?.fullName || patientName || "Patient";
  const phone = user?.phone || "";
  const dialCode = user?.countryCode || "+91";

  // 🔽 expand/collapse state — collapsed by default
  const [expanded, setExpanded] = useState(false);

  const [linkInput, setLinkInput] = useState(meetingLink || "");
  const [savingLink, setSavingLink] = useState(false);
  const [sending, setSending] = useState(false);
  const [generating, setGenerating] = useState(false);

  // 🔄 The link can change outside this card (auto link after booking, a
  // cancel clears it) — follow it, unless the doctor is mid-edit.
  const [prevMeetingLink, setPrevMeetingLink] = useState(meetingLink || "");
  if ((meetingLink || "") !== prevMeetingLink) {
    setPrevMeetingLink(meetingLink || "");
    if (linkInput.trim() === prevMeetingLink) setLinkInput(meetingLink || "");
  }

  // Auto-generates a Google Meet link (saves it; doctor still clicks Send after)
  const handleGenerateLink = async () => {
    if (generating) return;
    // the patient already has a link → make sure the doctor means to replace it
    if (
      meetingLinkSentAt &&
      !window.confirm(
        "The patient already has a meeting link. Generate a new one? The old link will stop working and you'll need to send the new one."
      )
    ) {
      return;
    }
    try {
      setGenerating(true);
      const updated = await generateMeetingLink(_id);
      setLinkInput(updated?.meetingLink || "");
      toast.success("Meeting link generated");
      onUpdated?.(updated);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to generate link");
    } finally {
      setGenerating(false);
    }
  };

  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [completing, setCompleting] = useState(false);

  // 🔁 reschedule modal state
  const [rescheduleModalOpen, setRescheduleModalOpen] = useState(false);
  const [rescheduling, setRescheduling] = useState(false);

  // doctor's own id for availability lookup (appointment.doctor may be id or populated)
  const doctorIdForSlots =
    appointment?.doctor?._id || appointment?.doctor || null;

  // mirrors backend/utils/reschedulePolicy.js MAX_RESCHEDULE_COUNT — no
  // 48-hour cutoff on the doctor side, only the customer side has that.
  const alreadyRescheduled = (appointment?.rescheduleCount || 0) >= 5;

  // Reschedules appointment with reason + new slot
  const handleRescheduleConfirm = async ({ scheduledAt, reason }) => {
    try {
      setRescheduling(true);
      const updated = await rescheduleDoctorAppointment(_id, { scheduledAt, reason });
      toast.success("Appointment rescheduled");
      setRescheduleModalOpen(false);
      onUpdated?.(updated);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to reschedule");
    } finally {
      setRescheduling(false);
    }
  };

  // 💊 prescription modal state
  const [rxModalOpen, setRxModalOpen] = useState(false);
  const [rxInput, setRxInput] = useState(prescription || "");
  const [savingRx, setSavingRx] = useState(false);
  const [sendingRx, setSendingRx] = useState(false);

  // Opens prescription modal, preloads current text
  const openRxModal = () => {
    setRxInput(prescription || "");
    setRxModalOpen(true);
  };

  // Saves prescription (does not send)
  // strip tags to check if there's real content (Quill leaves <p><br></p> when empty)
  const isRxEmpty = (html) =>
    !html || !html.replace(/<(.|\n)*?>/g, "").replace(/&nbsp;/g, " ").trim();

  const handleSaveRx = async () => {
    if (isRxEmpty(rxInput) || savingRx) return;
    try {
      setSavingRx(true);
      const updated = await setPrescription(_id, rxInput.trim());
      toast.success("Prescription saved");
      onUpdated?.(updated);
      setRxModalOpen(false);
    } catch (err) {
      toast.error(
        err?.response?.data?.message || "Failed to save prescription",
      );
    } finally {
      setSavingRx(false);
    }
  };

  // Sends saved prescription to patient
  const handleSendRx = async () => {
    if (sendingRx) return;
    if (!prescription) {
      toast.error("Save the prescription first");
      return;
    }
    try {
      setSendingRx(true);
      const updated = await sendPrescription(_id);
      toast.success("Prescription sent to patient");
      onUpdated?.(updated);
    } catch (err) {
      toast.error(
        err?.response?.data?.message || "Failed to send prescription",
      );
    } finally {
      setSendingRx(false);
    }
  };

  // 🧬 body profile modal state
  const [bpModalOpen, setBpModalOpen] = useState(false);
  const [bpLoading, setBpLoading] = useState(false);
  const [bodyProfile, setBodyProfile] = useState(null);
  const [bpLoaded, setBpLoaded] = useState(false); // avoids refetch on reopen

  // Opens modal + fetches patient body profile (once)
  const handleViewBodyProfile = async () => {
    setBpModalOpen(true);
    if (bpLoaded) return; // already have it
    try {
      setBpLoading(true);
      const profile = await fetchPatientBodyProfile(_id);
      setBodyProfile(profile);
      setBpLoaded(true);
    } catch (err) {
      toast.error(
        err?.response?.data?.message || "Failed to load body profile",
      );
    } finally {
      setBpLoading(false);
    }
  };

  const status = appointment.status;
  const pill = statusPill(status);

  const canCancel = ["pending", "confirmed"].includes(status);
  // ⏰ The link now goes out right at booking, so "Mark Complete" opens only
  // 5 min after the start (same rule as the backend). The timer shows it
  // even if the page was left open; > ~24 days away it waits for a reload.
  const completeOpensMs = new Date(appointment.scheduledAt).getTime() + 5 * 60 * 1000;
  const [completeOpenFor, setCompleteOpenFor] = useState(() =>
    Date.now() >= completeOpensMs ? completeOpensMs : null
  );
  useEffect(() => {
    const msLeft = completeOpensMs - Date.now();
    if (msLeft > 2147483647) return;
    const timer = setTimeout(() => setCompleteOpenFor(completeOpensMs), Math.max(msLeft, 0));
    return () => clearTimeout(timer);
  }, [completeOpensMs]);

  const canMarkComplete =
    ["pending", "confirmed"].includes(status) &&
    !!meetingLinkSentAt &&
    completeOpenFor === completeOpensMs;

  // 🚫 No Show — patient didn't join; allowed 15 min after the start time
  const [noShowConfirm, setNoShowConfirm] = useState(false);
  const [markingNoShow, setMarkingNoShow] = useState(false);
  const canMarkNoShow =
    ["pending", "confirmed"].includes(status) &&
    Date.now() >= new Date(appointment.scheduledAt).getTime() + 15 * 60 * 1000;

  const handleNoShow = async () => {
    try {
      setMarkingNoShow(true);
      const updated = await markAppointmentNoShow(_id);
      toast.success("Marked as No Show");
      setNoShowConfirm(false);
      onUpdated?.(updated);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to mark No Show");
    } finally {
      setMarkingNoShow(false);
    }
  };

  // Cancels appointment with a reason
  const handleCancelConfirm = async (reason) => {
    try {
      setCancelling(true);
      const updated = await cancelDoctorAppointment(_id, reason);
      toast.success("Appointment cancelled");
      setCancelModalOpen(false);
      onUpdated?.(updated);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to cancel");
    } finally {
      setCancelling(false);
    }
  };

  // Marks consultation complete
  const handleComplete = async () => {
    try {
      setCompleting(true);
      const updated = await markAppointmentComplete(_id);
      toast.success("Consultation marked complete");
      onUpdated?.(updated);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to mark complete");
    } finally {
      setCompleting(false);
    }
  };

  // Saves meeting link (no send yet)
  const handleSaveLink = async () => {
    if (!linkInput.trim() || savingLink) return;
    try {
      setSavingLink(true);
      const updated = await setMeetingLink(_id, linkInput.trim());
      toast.success("Meeting link saved");
      onUpdated?.(updated);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to save link");
    } finally {
      setSavingLink(false);
    }
  };

  // Sends saved meeting link to patient
  const handleSendLink = async () => {
    if (sending) return;
    if (!meetingLink) {
      toast.error("Save the link first");
      return;
    }
    try {
      setSending(true);
      const updated = await sendMeetingLink(_id);
      toast.success("Meeting link sent to patient (app, email & WhatsApp)");
      onUpdated?.(updated);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to send link");
    } finally {
      setSending(false);
    }
  };

  // 🎯 derived state for link button rendering
  const linkUnchanged = linkInput.trim() === (meetingLink || "");
  const wasSent = !!meetingLinkSentAt;

  // 💊 full rich-text toolbar for the prescription editor
  const quillModules = useMemo(
    () => ({
      toolbar: [
        [{ header: [1, 2, 3, false] }],
        ["bold", "italic", "underline", "strike"],
        [{ color: [] }, { background: [] }],
        [{ list: "ordered" }, { list: "bullet" }],
        [{ align: [] }],
        ["link", "clean"],
      ],
    }),
    []
  );


  return (
    <div
      className="
        bg-white rounded-2xl border border-gray-100
        shadow-[0_1px_3px_rgba(16,24,40,0.04)]
        overflow-hidden
      "
    >
      {/* ============================================ */}
      {/* 🔽 COLLAPSED HEADER (click to toggle)         */}
      {/* ============================================ */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center gap-3 p-4 sm:p-5 text-left hover:bg-gray-50/60 transition-colors"
      >
        {/* avatar */}
        <div className="w-11 h-11 rounded-full bg-emerald-500 flex items-center justify-center text-white text-sm font-bold flex-shrink-0 overflow-hidden">
          {user?.profilePhoto ? (
            <img
              src={buildUserPhotoUrl(user.profilePhoto, user.updatedAt)}
              alt={displayName}
              className="w-full h-full object-cover"
            />
          ) : (
            <span>{getInitials(displayName)}</span>
          )}
        </div>

        {/* name + time */}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-gray-900 truncate">
            @{displayName}
          </p>
          <p className="text-xs text-gray-500 mt-0.5 flex items-center gap-1.5">
            <Clock size={11} />
            {formatUtcTime24h(scheduledAt)}
            <span className="text-gray-300">•</span>
            <span className="text-gray-500">
              {appointment?.platform
                ? appointment.platform.charAt(0).toUpperCase() +
                  appointment.platform.slice(1)
                : "Zealtho"}
            </span>
          </p>
          {appointment.caseInfo && (
            <span className="block mt-1">
              <CaseChip info={appointment.caseInfo} />
            </span>
          )}
        </div>

        {/* status pill */}
        <span
          className={`hidden sm:inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border flex-shrink-0 ${pill.cls}`}
        >
          {pill.label}
        </span>

        {/* chevron — rotates when expanded */}
        <ChevronDown
          size={18}
          className={`text-gray-400 flex-shrink-0 transition-transform duration-200 ${
            expanded ? "rotate-180" : ""
          }`}
        />
      </button>

      {/* ============================================ */}
      {/* 📂 EXPANDED BODY                              */}
      {/* ============================================ */}
      <div
        className={`grid transition-all duration-500 ease-in-out ${
          expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        }`}
      >
        <div className="overflow-hidden">
          <div className="px-4 sm:px-5 pb-5 pt-1 border-t border-gray-100">
            {/* 📞 phone + status (mobile shows status here) */}
            <div className="flex items-center justify-between gap-2 mt-3 mb-1">
              <p className="text-xs text-gray-500 flex items-center gap-1">
                <span aria-hidden>📞</span>
                <span>{maskPhone(phone, dialCode)}</span>
              </p>
              <span
                className={`sm:hidden inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${pill.cls}`}
              >
                {pill.label}
              </span>
            </div>

            {/* ⏰ SCHEDULE + PROGRAM */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
              <div className="border border-gray-200 rounded-xl px-3 py-2.5 bg-gray-50/30">
                <div className="flex items-center gap-1.5 text-[11px] text-gray-500 font-semibold tracking-wide">
                  <Clock size={11} />
                  Scheduled Time
                </div>
                <p className="text-sm font-bold text-gray-900 mt-1">
                  {formatUtcTime24h(scheduledAt)}
                </p>
              </div>

              <div className="border border-gray-200 rounded-xl px-3 py-2.5 bg-gray-50/30">
                <div className="text-[11px] text-gray-500 font-semibold tracking-wide">
                  Program
                </div>
                <span className="inline-flex items-center mt-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-100">
                  {appointment?.platform
                    ? appointment.platform.charAt(0).toUpperCase() +
                      appointment.platform.slice(1)
                    : "Zealtho"}
                </span>
              </div>
            </div>

            {/* 💊 PRESCRIPTION */}
            <div className="mt-4 rounded-xl border border-gray-200 p-3">
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-[11px] text-gray-500 font-semibold tracking-wide flex items-center gap-1.5">
                  <Pill size={12} className="text-indigo-500" />
                  Prescription & Diet Plan
                </p>
                {/* sent status pill */}
                {prescriptionSentAt && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-100">
                    Sent
                  </span>
                )}
              </div>

              {/* saved prescription preview */}
              {prescription ? (
                <div className="mb-3">
                  <ClampedRx
                    html={prescription}
                    className="text-sm text-gray-800 break-words leading-relaxed prose prose-sm max-w-none ql-rendered"
                    accent="#4F46E5"
                    fade="#FFFFFF"
                  />
                </div>
              ) : (
                <p className="text-xs text-gray-400 italic mb-3">
                  No prescription added yet.
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                {/* give / edit button */}
                <button
                  type="button"
                  onClick={openRxModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors"
                >
                  <Pill size={12} />
                  {prescription ? "Edit Prescription" : "Give Prescription"}
                </button>

                {/* send button — only if prescription exists */}
                {prescription && (
                  <button
                    type="button"
                    onClick={handleSendRx}
                    disabled={sendingRx}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 ${
                      prescriptionSentAt
                        ? "text-gray-600 bg-gray-100 border border-gray-200 hover:bg-gray-200"
                        : "text-white bg-emerald-500 hover:bg-emerald-600"
                    }`}
                    title={
                      prescriptionSentAt ? "Click to resend" : "Send to patient"
                    }
                  >
                    {sendingRx ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <Send size={12} />
                    )}
                    {prescriptionSentAt ? "Sent to Patient" : "Send to Patient"}
                  </button>
                )}
              </div>
            </div>

            {/* 🗒️ DOCTOR NOTES (private, after the consultation) */}
            <DoctorNotes appointment={appointment} onUpdated={onUpdated} />

            {/* 🧬 BODY PROFILE BUTTON */}
            <button
              type="button"
              onClick={handleViewBodyProfile}
              className="mt-4 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-indigo-600 border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 transition-colors"
            >
              <HeartPulse size={14} />
              See Body Profile
            </button>

            {/* 🗂️ CASE HISTORY — earlier visits in the same case */}
            <CaseHistory appointment={appointment} />

            {/* 🩹 PATIENT PROBLEM */}
            <div className="mt-4 rounded-xl border border-gray-200 bg-gray-50/40 p-3">
              <p className="text-[11px] text-gray-500 font-semibold tracking-wide mb-1">
                Patient's Problem
              </p>
              {notes ? (
                // break-words stops long text from breaking layout
                <p className="text-sm text-gray-800 whitespace-pre-wrap break-words leading-relaxed">
                  {notes}
                </p>
              ) : (
                <p className="text-xs text-gray-400 italic">
                  Patient didn't describe a problem.
                </p>
              )}
            </div>

            {/* 📄 PATIENT REPORTS */}
            <PatientReports appointment={appointment} />

            {/* 🔗 MEETING LINK */}
            <div className="mt-4">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <p className="text-xs text-gray-500 font-medium">
                  Meeting Link
                </p>
                {/* 🎥 auto-generate a Google Meet link */}
                <button
                  type="button"
                  onClick={handleGenerateLink}
                  disabled={generating || savingLink || sending}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-indigo-600 border border-indigo-200 hover:bg-indigo-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {generating ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Video size={12} />
                  )}
                  Generate Link
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <LinkIcon
                    size={14}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
                  />
                  <input
                    type="url"
                    value={linkInput}
                    onChange={(e) => setLinkInput(e.target.value)}
                    placeholder="https://meet.google.com/..."
                    disabled={savingLink || sending}
                    className="w-full pl-9 pr-3 py-2.5 bg-white border border-gray-200 rounded-xl text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 disabled:bg-gray-50 disabled:cursor-not-allowed transition-colors"
                  />
                </div>

                {/* SAVE / SENT / SEND */}
                {!meetingLink || !linkUnchanged ? (
                  <button
                    type="button"
                    onClick={handleSaveLink}
                    disabled={!linkInput.trim() || savingLink}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex-shrink-0"
                  >
                    {savingLink ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : null}
                    Save
                  </button>
                ) : wasSent ? (
                  <button
                    type="button"
                    onClick={handleSendLink}
                    disabled={sending}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-gray-600 bg-gray-100 border border-gray-200 hover:bg-gray-200 transition-colors flex-shrink-0"
                    title="Click to resend"
                  >
                    Sent to Patient
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleSendLink}
                    disabled={sending}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex-shrink-0"
                  >
                    {sending ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <Send size={12} />
                    )}
                    Send
                  </button>
                )}
              </div>

              {/* 📤 how the patient got it */}
              {wasSent && meetingLink && linkUnchanged && (
                <p className="mt-1.5 text-[11px] text-gray-500">
                  {meetingLinkSentBy === "auto"
                    ? "Created and sent automatically after booking — patient and you got it in the app, by email and WhatsApp."
                    : "Sent to the patient in the app, by email and WhatsApp."}
                </p>
              )}

              {/* 🎬 JOIN BUTTON */}
              {wasSent && meetingLink && (
                <a
                  href={meetingLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors shadow-[0_4px_10px_rgba(79,70,229,0.25)]"
                >
                  <Video size={12} />
                  Join
                </a>
              )}

              {/* ✅ COMPLETE + ❌ CANCEL */}
              <div className="mt-3 flex flex-wrap gap-2">
                {canMarkComplete && (
                  <button
                    type="button"
                    onClick={handleComplete}
                    disabled={completing}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-emerald-500 hover:bg-emerald-600 transition-colors disabled:opacity-50"
                  >
                    {completing ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <CheckCircle size={12} />
                    )}
                    Mark Complete
                  </button>
                )}

                {canMarkNoShow &&
                  (noShowConfirm ? (
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <span className="text-xs text-gray-600">Patient didn't join?</span>
                      <button
                        type="button"
                        onClick={handleNoShow}
                        disabled={markingNoShow}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-gray-700 hover:bg-gray-800 transition-colors disabled:opacity-50"
                      >
                        {markingNoShow ? <Loader2 size={12} className="animate-spin" /> : <UserX size={12} />}
                        Yes, No Show
                      </button>
                      <button
                        type="button"
                        onClick={() => setNoShowConfirm(false)}
                        disabled={markingNoShow}
                        className="px-3 py-2 rounded-xl text-xs font-semibold text-gray-600 border border-gray-200 hover:bg-gray-50 transition-colors disabled:opacity-50"
                      >
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setNoShowConfirm(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-gray-700 border border-gray-300 hover:bg-gray-50 transition-colors"
                    >
                      <UserX size={12} />
                      Mark No Show
                    </button>
                  ))}

                {canCancel && !alreadyRescheduled && (
                  <button
                    type="button"
                    onClick={() => setRescheduleModalOpen(true)}
                    disabled={rescheduling}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-indigo-600 border border-indigo-200 hover:bg-indigo-50 transition-colors disabled:opacity-50"
                  >
                    <Clock size={12} />
                    Reschedule
                  </button>
                )}

                {canCancel && (
                  <button
                    type="button"
                    onClick={() => setCancelModalOpen(true)}
                    disabled={cancelling}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-red-600 border border-red-200 hover:bg-red-50 transition-colors disabled:opacity-50"
                  >
                    <X size={12} />
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 💊 PRESCRIPTION MODAL */}
      <Modal isOpen={rxModalOpen} onClose={() => setRxModalOpen(false)}>
        <h2 className="text-lg font-bold text-gray-900 mb-1">
          {prescription ? "Edit Prescription" : "Give Prescription"}
        </h2>
        <p className="text-xs text-gray-500 mb-4">
          Write the prescription for {displayName}. You can edit and resend
          anytime.
        </p>

        {/* prescription rich-text editor — fixed height, internal scroll */}
        <div className="rx-quill">
          <ReactQuill
            theme="snow"
            value={rxInput}
            onChange={(val) => setRxInput(val.slice(0, 8000))}
            modules={quillModules}
            placeholder="e.g. Tab Paracetamol 500mg — twice daily after meals for 3 days…"
          />
        </div>

        {/* character counter (counts visible text, not HTML tags) */}
        <div className="text-right text-[11px] text-gray-400 mt-1">
          {rxInput.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").length}/5000
        </div>

        <style>{`
          .rx-quill .ql-toolbar {
            border-top-left-radius: 0.75rem;
            border-top-right-radius: 0.75rem;
            position: sticky;
            top: 0;
            background: #fff;
            z-index: 1;
          }
          .rx-quill .ql-container {
            border-bottom-left-radius: 0.75rem;
            border-bottom-right-radius: 0.75rem;
            font-size: 0.875rem;
          }
          /* the actual editable area scrolls instead of growing the modal */
          .rx-quill .ql-editor {
            min-height: 180px;
            max-height: 38vh;
            overflow-y: auto;
          }
        `}</style>

        {/* modal actions */}
        <div className="flex items-center justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={() => setRxModalOpen(false)}
            className="px-4 py-2 rounded-full text-sm font-medium text-gray-600 hover:bg-gray-100 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSaveRx}
            disabled={!rxInput.trim() || savingRx}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {savingRx && <Loader2 size={14} className="animate-spin" />}
            Save
          </button>
        </div>
      </Modal>

      {/* 🧬 BODY PROFILE MODAL */}
      <Modal isOpen={bpModalOpen} onClose={() => setBpModalOpen(false)}>
        <div className="max-h-[75vh] overflow-y-auto pr-1">
          <h2 className="text-lg font-bold text-gray-900 mb-4">
            Patient Body Profile
          </h2>
          {bpLoading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-16 bg-gray-100 rounded-xl animate-pulse"
                />
              ))}
            </div>
          ) : (
            <BodyProfileView bodyProfile={bodyProfile} programId={appointment?.platform || "zealtho"} />
          )}
        </div>
      </Modal>

      {/* ❌ CANCEL MODAL */}
      <CancelReasonModal
        open={cancelModalOpen}
        onClose={() => setCancelModalOpen(false)}
        onConfirm={handleCancelConfirm}
        loading={cancelling}
      />

      {/* 🔁 RESCHEDULE MODAL */}
      <RescheduleModal
        open={rescheduleModalOpen}
        onClose={() => setRescheduleModalOpen(false)}
        onConfirm={handleRescheduleConfirm}
        loading={rescheduling}
        doctorId={doctorIdForSlots}
        themeColor="#4F46E5"
      />
    </div>
  );
};

export default AppointmentCard;
