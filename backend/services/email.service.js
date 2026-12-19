// services/email.service.js
// Sends OTP + appointment reminder emails via Nodemailer (Gmail SMTP).

const nodemailer = require("nodemailer");
const { formatInZone, DEFAULT_TIMEZONE } = require("../utils/timezone");

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

// 🔒 Escapes admin-authored free text (e.g. a deactivation description)
// before it's dropped into an HTML email, so stray "<"/">" can't break
// rendering or inject markup.
const escapeHtml = (str) =>
  String(str || "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[c]);

// ============================================
// 🔐 OTP EMAIL (existing — unchanged)
// ============================================
const sendEmail = async (to, otp) => {
  try {
    await transporter.sendMail({
      from: `"Zealtho" <${process.env.EMAIL_USER}>`,
      to,
      subject: "Your OTP Code",
      html: `
        <h2>Zealtho Verification Code</h2>
        <p>Your OTP is:</p>
        <h1>${otp}</h1>
        <p>This OTP is valid for 5 minutes.</p>
      `,
    });
  } catch (error) {
    console.error("Email Error:", error.message);
    throw new Error("Failed to send email");
  }
};

// ============================================
// 🛠️ HELPER — format date/time for emails
// ============================================
// Renders in the RECIPIENT's own zone (not a fixed UTC/server zone) —
// pass the recipient's stored `timezone`; defaults to the company's home
// zone if none is known (matches pre-existing behavior for old data).
const formatAppointmentTime = (date, timeZone = DEFAULT_TIMEZONE) => {
  return formatInZone(date, timeZone, "dateTime12");
};

// 🔗 Only a plain http(s) URL may go into an email link
const safeMeetingLink = (url) => {
  const v = typeof url === "string" ? url.trim() : "";
  return /^https?:\/\/[^\s"'<>]+$/i.test(v) ? v : "";
};

// 🎥 "Join Video Call" button + the raw link (for mail apps that block buttons)
const joinButtonHtml = (meetingLink) => {
  const link = safeMeetingLink(meetingLink);
  if (!link) return "";
  const href = escapeHtml(link);
  return `
          <p style="margin: 20px 0 8px;">
            <a href="${href}" style="display: inline-block; background: #4f46e5; color: #ffffff; text-decoration: none; padding: 10px 22px; border-radius: 8px; font-weight: bold; font-size: 14px;">Join Video Call</a>
          </p>
          <p style="margin: 0 0 16px; font-size: 12px; color: #6b7280; word-break: break-all;">Or open this link: <a href="${href}" style="color: #4f46e5;">${href}</a></p>`;
};

// ============================================
// 📧 24-HOUR APPOINTMENT REMINDER
// ============================================
const sendAppointmentReminder24h = async ({
  to,
  recipientName,
  otherPartyName,
  scheduledAt,
  isDoctor = false,
  timezone = DEFAULT_TIMEZONE,
  meetingLink = "",
  durationMinutes = 20,
}) => {
  const formattedTime = formatAppointmentTime(scheduledAt, timezone);
  const otherPartyLabel = isDoctor ? "patient" : "doctor";

  try {
    await transporter.sendMail({
      from: `"Zealtho" <${process.env.EMAIL_USER}>`,
      to,
      subject: "Reminder: Your appointment is tomorrow",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #f97316;">Appointment Reminder</h2>
          <p>Hi ${escapeHtml(recipientName)},</p>
          <p>This is a friendly reminder that you have a consultation scheduled with your ${otherPartyLabel} <strong>${escapeHtml(otherPartyName)}</strong> tomorrow.</p>
          <div style="background: #fff7ed; border-left: 4px solid #f97316; padding: 12px 16px; margin: 20px 0;">
            <p style="margin: 0; font-size: 14px;"><strong>📅 ${formattedTime}</strong></p>
          </div>${joinButtonHtml(meetingLink)}
          <p>Please be on time and ensure your internet connection is stable. The consultation duration is <strong>${Number(durationMinutes) || 20} minutes</strong>.</p>
          <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">— The Zealtho Team</p>
        </div>
      `,
    });
  } catch (error) {
    console.error("24h Reminder Email Error:", error.message);
  }
};

// ============================================
// 📧 1-HOUR APPOINTMENT REMINDER
// ============================================
const sendAppointmentReminder1h = async ({
  to,
  recipientName,
  otherPartyName,
  scheduledAt,
  isDoctor = false,
  timezone = DEFAULT_TIMEZONE,
  meetingLink = "",
  durationMinutes = 20,
}) => {
  const formattedTime = formatAppointmentTime(scheduledAt, timezone);
  const otherPartyLabel = isDoctor ? "patient" : "doctor";

  try {
    await transporter.sendMail({
      from: `"Zealtho" <${process.env.EMAIL_USER}>`,
      to,
      subject: "Reminder: Your appointment is in 1 hour",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #dc2626;">Your appointment is in 1 hour</h2>
          <p>Hi ${escapeHtml(recipientName)},</p>
          <p>Your consultation with your ${otherPartyLabel} <strong>${escapeHtml(otherPartyName)}</strong> is starting soon.</p>
          <div style="background: #fef2f2; border-left: 4px solid #dc2626; padding: 12px 16px; margin: 20px 0;">
            <p style="margin: 0; font-size: 14px;"><strong>📅 ${formattedTime}</strong></p>
          </div>${joinButtonHtml(meetingLink)}
          <p>Please ensure you're ready to join the meeting on time. The consultation will last <strong>${Number(durationMinutes) || 20} minutes</strong>.</p>
          <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">— The Zealtho Team</p>
        </div>
      `,
    });
  } catch (error) {
    console.error("1h Reminder Email Error:", error.message);
  }
};

// ============================================
// 📧 RESCHEDULE NOTIFICATION
// ============================================
// Sent to the OTHER party when an appointment is rescheduled.
const sendRescheduleNotification = async ({
  to,
  recipientName,
  otherPartyName,
  oldTime,
  newTime,
  reason,
  rescheduledByLabel, // "patient" | "doctor"
  isDoctor = false,
  timezone = DEFAULT_TIMEZONE,
  meetingLink = "", // same room — the link doesn't change on reschedule
  durationMinutes = 20,
}) => {
  const oldFormatted = formatAppointmentTime(oldTime, timezone);
  const newFormatted = formatAppointmentTime(newTime, timezone);
  const otherPartyLabel = isDoctor ? "patient" : "doctor";

  try {
    await transporter.sendMail({
      from: `"Zealtho" <${process.env.EMAIL_USER}>`,
      to,
      subject: "Your appointment has been rescheduled",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #f97316;">Appointment Rescheduled</h2>
          <p>Hi ${escapeHtml(recipientName)},</p>
          <p>Your consultation with your ${otherPartyLabel} <strong>${escapeHtml(otherPartyName)}</strong> has been rescheduled by the ${escapeHtml(rescheduledByLabel)}.</p>
          <div style="background: #f9fafb; border-left: 4px solid #9ca3af; padding: 12px 16px; margin: 16px 0;">
            <p style="margin: 0; font-size: 13px; color: #6b7280; text-decoration: line-through;">Previous: ${oldFormatted}</p>
          </div>
          <div style="background: #fff7ed; border-left: 4px solid #f97316; padding: 12px 16px; margin: 16px 0;">
            <p style="margin: 0; font-size: 14px;"><strong>📅 New time: ${newFormatted}</strong></p>
          </div>
          ${reason ? `<p style="font-size: 14px;"><strong>Reason:</strong> ${escapeHtml(reason)}</p>` : ""}${
            safeMeetingLink(meetingLink)
              ? `
          <p style="font-size: 14px; margin-bottom: 0;">Your meeting link stays the same:</p>${joinButtonHtml(meetingLink)}`
              : ""
          }
          <p>Please update your calendar. The consultation duration is <strong>${Number(durationMinutes) || 20} minutes</strong>.</p>
          <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">— The Zealtho Team</p>
        </div>
      `,
    });
  } catch (error) {
    console.error("Reschedule Email Error:", error.message);
  }
};

// ============================================
// 🎥 MEETING LINK EMAIL (patient + doctor)
// ============================================
// Sent by meetingLink.service when a link is auto-created after booking,
// re-sent after a reschedule, or sent/re-sent by the doctor.
// Returns true/false — never throws.
const MEETING_EMAIL_COPY = {
  booked: { subject: "Your consultation meeting link", heading: "Your Meeting Link" },
  rescheduled: { subject: "Meeting link for your rescheduled consultation", heading: "Updated Consultation Time" },
  doctor: { subject: "Meeting link for your consultation", heading: "Your Meeting Link" },
};

const sendMeetingLinkEmail = async ({
  to,
  recipientName,
  otherPartyName,
  scheduledAt,
  meetingLink,
  isDoctor = false,
  timezone = DEFAULT_TIMEZONE,
  durationMinutes = 20,
  trigger = "booked", // "booked" | "rescheduled" | "doctor"
}) => {
  if (!to || !safeMeetingLink(meetingLink)) return false;

  const copy = MEETING_EMAIL_COPY[trigger] || MEETING_EMAIL_COPY.booked;
  const formattedTime = formatAppointmentTime(scheduledAt, timezone);
  const otherPartyLabel = isDoctor ? "patient" : "doctor";
  const intro =
    trigger === "rescheduled"
      ? `Your consultation with your ${otherPartyLabel} <strong>${escapeHtml(otherPartyName)}</strong> has a new time. The meeting link is below.`
      : `Here is the video call link for your consultation with your ${otherPartyLabel} <strong>${escapeHtml(otherPartyName)}</strong>.`;

  try {
    await transporter.sendMail({
      from: `"Zealtho" <${process.env.EMAIL_USER}>`,
      to,
      subject: copy.subject,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #4f46e5;">${copy.heading}</h2>
          <p>Hi ${escapeHtml(recipientName)},</p>
          <p>${intro}</p>
          <div style="background: #eef2ff; border-left: 4px solid #4f46e5; padding: 12px 16px; margin: 20px 0;">
            <p style="margin: 0; font-size: 14px;"><strong>📅 ${formattedTime}</strong></p>
          </div>${joinButtonHtml(meetingLink)}
          <p>Please join on time. The consultation duration is <strong>${Number(durationMinutes) || 20} minutes</strong>. This link is only for you and your ${otherPartyLabel} — please don't share it.</p>
          <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">— The Zealtho Team</p>
        </div>
      `,
    });
    return true;
  } catch (error) {
    console.error("Meeting Link Email Error:", error.message);
    return false;
  }
};

// ============================================
// 📧 PLAN EXPIRY REMINDER
// ============================================
// Sent daily during the last 7 days before a subscription expires.
const sendPlanExpiryReminder = async ({
  to,
  recipientName,
  programName,
  endDate,
  daysLeft,
  timezone = DEFAULT_TIMEZONE,
}) => {
  const formattedEnd = formatInZone(endDate, timezone, "date");
  const dayLabel = daysLeft <= 0 ? "today" : daysLeft === 1 ? "in 1 day" : `in ${daysLeft} days`;

  try {
    await transporter.sendMail({
      from: `"Zealtho" <${process.env.EMAIL_USER}>`,
      to,
      subject: `Your ${programName} plan expires ${dayLabel}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #f97316;">Your Plan Is About to Expire</h2>
          <p>Hi ${recipientName},</p>
          <p>Your <strong>${programName}</strong> subscription expires <strong>${dayLabel}</strong>.</p>
          <div style="background: #fff7ed; border-left: 4px solid #f97316; padding: 12px 16px; margin: 20px 0;">
            <p style="margin: 0; font-size: 14px;"><strong>📅 Expires on: ${formattedEnd}</strong></p>
          </div>
          <p>Renew now to keep your access to videos, progress tracking, and free doctor consultations without interruption.</p>
          <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">— The Zealtho Team</p>
        </div>
      `,
    });
  } catch (error) {
    console.error("Plan Expiry Email Error:", error.message);
  }
};

// ============================================
// 🎂 BIRTHDAY WISH
// ============================================
const sendBirthdayWish = async ({ to, recipientName }) => {
  try {
    await transporter.sendMail({
      from: `"Zealtho" <${process.env.EMAIL_USER}>`,
      to,
      subject: "Happy Birthday from Zealtho! 🎉",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #f97316;">Happy Birthday, ${recipientName}! 🎂</h2>
          <p>Wishing you a wonderful day filled with health, happiness, and good energy.</p>
          <div style="background: #fff7ed; border-left: 4px solid #f97316; padding: 12px 16px; margin: 20px 0;">
            <p style="margin: 0; font-size: 14px;">🎁 Here's to another year of progress on your wellness journey. We're glad to have you with us!</p>
          </div>
          <p>Have an amazing day.</p>
          <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">— The Zealtho Team</p>
        </div>
      `,
    });
  } catch (error) {
    console.error("Birthday Email Error:", error.message);
  }
};

// ============================================
// 👋 WELCOME EMAIL (after signup verification) — ticket/card style
// ============================================
const sendWelcomeEmail = async ({ to, recipientName }) => {
  const name = recipientName || "there";
  const brandColor = "#2563EB";
  try {
    await transporter.sendMail({
      from: `"Zealtho" <${process.env.EMAIL_USER}>`,
      to,
      subject: "Welcome to Zealtho! 🎉",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background:#ffffff;">
          <div style="text-align:center; padding:28px 20px 8px;">
            <span style="font-size:22px; font-weight:800; color:${brandColor}; letter-spacing:0.5px;">Zealtho</span>
          </div>
          <div style="text-align:center; padding:10px 24px;">
            <div style="width:64px; height:64px; border-radius:50%; background:#2563EB1A; display:inline-block; line-height:64px; font-size:30px;">✅</div>
            <h2 style="color:#111827; margin:18px 0 4px;">Welcome, ${name}!</h2>
            <p style="color:#6B7280; font-size:14px; margin:0;">Your account is all set. We're glad to have you.</p>
          </div>
          <div style="margin:24px; border:1px dashed #D1D5DB; border-radius:14px; padding:20px; background:#F9FAFB;">
            <p style="margin:0 0 6px; font-size:14px; color:#374151;"><strong>Getting started</strong></p>
            <p style="margin:0; font-size:13px; color:#6B7280; line-height:1.6;">Explore your dashboard, track your daily progress, and book your free doctor consultations included with your plan.</p>
          </div>
          <div style="text-align:center; padding:0 24px 10px;">
            <span style="display:inline-block; background:${brandColor}; color:#ffffff; font-size:14px; font-weight:600; padding:11px 26px; border-radius:9999px;">Welcome aboard</span>
          </div>
          <div style="background:${brandColor}; color:#ffffff; text-align:center; padding:22px; margin-top:18px;">
            <p style="margin:0; font-size:13px; opacity:0.95;">We look forward to supporting your wellness journey.</p>
            <p style="margin:8px 0 0; font-size:11px; opacity:0.8;">© ${new Date().getFullYear()} Zealtho. All rights reserved.</p>
          </div>
        </div>
      `,
    });
  } catch (error) {
    console.error("Welcome Email Error:", error.message);
  }
};

// ============================================
// 🚫 ACCOUNT DEACTIVATED
// `reasonLabel` — the admin's selected reason (e.g. "Violation of Terms &
// Conditions"); `description` — their optional free-text detail, shown
// verbatim to the user per the client spec.
// ============================================
const sendAccountDeactivatedEmail = async ({ to, recipientName, reasonLabel, description }) => {
  const name = recipientName || "there";
  const reason = reasonLabel || "a violation of our Terms & Conditions";
  try {
    await transporter.sendMail({
      from: `"Zealtho" <${process.env.EMAIL_USER}>`,
      to,
      subject: "Your Zealtho account has been deactivated",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #dc2626;">Account Deactivated</h2>
          <p>Hi ${name},</p>
          <p>Your Zealtho account has been deactivated for: <strong>${escapeHtml(reason)}</strong>.</p>
          ${description ? `<div style="background: #f9fafb; border-left: 4px solid #9ca3af; padding: 12px 16px; margin: 16px 0;"><p style="margin: 0; font-size: 14px; color: #374151;">${escapeHtml(description)}</p></div>` : ""}
          <div style="background: #fef2f2; border-left: 4px solid #dc2626; padding: 12px 16px; margin: 20px 0;">
            <p style="margin: 0; font-size: 14px;">Contact admin for support and help if you believe this is a mistake.</p>
          </div>
          <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">— The Zealtho Team</p>
        </div>
      `,
    });
  } catch (error) {
    console.error("Account Deactivated Email Error:", error.message);
  }
};

// ============================================
// ✅ ACCOUNT REACTIVATED
// ============================================
const sendAccountReactivatedEmail = async ({ to, recipientName }) => {
  const name = recipientName || "there";
  try {
    await transporter.sendMail({
      from: `"Zealtho" <${process.env.EMAIL_USER}>`,
      to,
      subject: "Your Zealtho account has been reactivated",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #16a34a;">Account Reactivated</h2>
          <p>Hi ${name},</p>
          <p>Good news — your Zealtho account has been reactivated. You can sign in again as usual.</p>
          <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">— The Zealtho Team</p>
        </div>
      `,
    });
  } catch (error) {
    console.error("Account Reactivated Email Error:", error.message);
  }
};

// ============================================
// 📧 ACCOUNT EMAIL CHANGED BY SUPER ADMIN
// THROWS on failure, so the admin can be told if the notice wasn't delivered.
// ============================================
const sendEmailChangedByAdmin = async ({
  to,
  recipientName,
  previousEmail,
  currentEmail,
  signsInWithGoogle,
  changedAt,
  timeZone,
}) => {
  const name = recipientName || "there";
  const when = formatAppointmentTime(changedAt, timeZone || DEFAULT_TIMEZONE);
  const signInNote = signsInWithGoogle
    ? "You can keep using Continue with Google with the same Google account. Your plans and appointments have not changed."
    : "Please sign in with your current email from now on. Your password, plans and appointments have not changed.";
  const label = "padding: 10px 12px; border: 1px solid #e5e7eb; background: #f9fafb; color: #6b7280; width: 38%;";
  const value = "padding: 10px 12px; border: 1px solid #e5e7eb; word-break: break-all;";

  await transporter.sendMail({
    from: `"Zealtho" <${process.env.EMAIL_USER}>`,
    to,
    subject: "Your Zealtho account email has been changed",
    text: [
      `Hi ${name},`,
      "",
      "The Super Admin has changed the email address on your Zealtho account.",
      "",
      `Previous email: ${previousEmail}`,
      `Current email: ${currentEmail}`,
      `Changed on: ${when}`,
      "",
      signInNote,
      "If you did not ask for this change, please contact admin for support.",
      "",
      "- The Zealtho Team",
    ].join("\n"),
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #1f2937;">Account Email Changed</h2>
        <p>Hi ${escapeHtml(name)},</p>
        <p>The Super Admin has changed the email address on your Zealtho account.</p>
        <table role="presentation" style="width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 14px;">
          <tr><td style="${label}">Previous email</td><td style="${value}">${escapeHtml(previousEmail)}</td></tr>
          <tr><td style="${label}">Current email</td><td style="${value}"><strong>${escapeHtml(currentEmail)}</strong></td></tr>
          <tr><td style="${label}">Changed on</td><td style="${value}">${escapeHtml(when)}</td></tr>
        </table>
        <div style="background: #fff7ed; border-left: 4px solid #f97316; padding: 12px 16px; margin: 20px 0;">
          <p style="margin: 0; font-size: 14px;">${escapeHtml(signInNote)}</p>
        </div>
        <p style="font-size: 14px;">If you did not ask for this change, please contact admin for support.</p>
        <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">— The Zealtho Team</p>
      </div>
    `,
  });
};

// ============================================
// ⏰ FREE TRIAL EXPIRING SOON (YogaT20)
// ============================================
const sendTrialExpiryReminder = async ({ to, recipientName, daysLeft }) => {
  const name = recipientName || "there";
  const dayLabel = daysLeft <= 0 ? "today" : daysLeft === 1 ? "in 1 day" : `in ${daysLeft} days`;
  try {
    await transporter.sendMail({
      from: `"Zealtho" <${process.env.EMAIL_USER}>`,
      to,
      subject: `Your free YogaT20 trial ends ${dayLabel}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #f97316;">Your Free Trial Is Ending Soon</h2>
          <p>Hi ${name},</p>
          <p>Your free YogaT20 trial ends <strong>${dayLabel}</strong>.</p>
          <p>Upgrade now to keep uninterrupted access to your videos, progress tracking, and free doctor consultations.</p>
          <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">— The Zealtho Team</p>
        </div>
      `,
    });
  } catch (error) {
    console.error("Trial Expiry Email Error:", error.message);
  }
};

// ============================================
// 🆓 FREE TRIAL MESSAGE (YogaT20) — trial reminders, trial ended, trial
// available again (trialNotification.service). Plain text in, escaped here.
// Returns true/false — never throws.
// ============================================
const sendTrialMessageEmail = async ({ to, recipientName, subject, heading, lines = [], ctaUrl = "", ctaLabel = "View Plans" }) => {
  if (!to) return false;
  const safeUrl = safeMeetingLink(ctaUrl); // plain http(s) only
  try {
    await transporter.sendMail({
      from: `"Zealtho" <${process.env.EMAIL_USER}>`,
      to,
      subject,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #f97316;">${escapeHtml(heading)}</h2>
          <p>Hi ${escapeHtml(recipientName || "there")},</p>
          ${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("")}
          ${
            safeUrl
              ? `<p style="margin: 24px 0;"><a href="${escapeHtml(safeUrl)}" style="display: inline-block; background: #f97316; color: #ffffff; text-decoration: none; padding: 11px 24px; border-radius: 999px; font-weight: bold; font-size: 14px;">${escapeHtml(ctaLabel)}</a></p>`
              : ""
          }
          <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">— The Zealtho Team</p>
        </div>
      `,
    });
    return true;
  } catch (error) {
    console.error("Trial Message Email Error:", error.message);
    return false;
  }
};

// ============================================
// 🎉 FREE TRIAL APPROVED (YogaT20)
// ============================================
const sendTrialApprovedEmail = async ({ to, recipientName, daysCount = 14 }) => {
  const name = recipientName || "there";
  try {
    await transporter.sendMail({
      from: `"Zealtho" <${process.env.EMAIL_USER}>`,
      to,
      subject: "Your free YogaT20 trial is approved! 🎉",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #16a34a;">Free Trial Approved</h2>
          <p>Hi ${name},</p>
          <p>Great news — your ${daysCount}-day free YogaT20 trial has been approved and is now active. You have full access to your dashboard.</p>
          <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">— The Zealtho Team</p>
        </div>
      `,
    });
  } catch (error) {
    console.error("Trial Approved Email Error:", error.message);
  }
};

// ============================================
// ❌ FREE TRIAL REJECTED (YogaT20) — user can submit again
// ============================================
const sendTrialRejectedEmail = async ({ to, recipientName, reason }) => {
  const name = recipientName || "there";
  try {
    await transporter.sendMail({
      from: `"Zealtho" <${process.env.EMAIL_USER}>`,
      to,
      subject: "Update on your YogaT20 free trial request",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #dc2626;">Free Trial Request Declined</h2>
          <p>Hi ${name},</p>
          <p>Your free YogaT20 trial request wasn't approved this time.</p>
          ${reason ? `<div style="background: #f9fafb; border-left: 4px solid #9ca3af; padding: 12px 16px; margin: 16px 0;"><p style="margin: 0; font-size: 14px; color: #374151;">${escapeHtml(reason)}</p></div>` : ""}
          <p>You're welcome to submit a new request anytime.</p>
          <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">— The Zealtho Team</p>
        </div>
      `,
    });
  } catch (error) {
    console.error("Trial Rejected Email Error:", error.message);
  }
};

// ============================================
// 📨 GENERIC SEND — used by the admin-portal notifications
// Unlike the helpers above this THROWS on failure, so the caller can
// report whether the email was really delivered.
// ============================================
const sendRawEmail = async ({ to, subject, html, text, fromName = "Zealtho", attachments, replyTo }) => {
  await transporter.sendMail({
    from: `"${fromName}" <${process.env.EMAIL_USER}>`,
    to,
    subject,
    html,
    text,
    ...(attachments ? { attachments } : {}),
    ...(replyTo ? { replyTo } : {}),
  });
};

// ============================================
// 📊 PROGRESS REPORT EXPORT (sent once, when a plan ends)
// Body: a readable summary (totals, per-tracker averages vs goal, and a bar
// per month / week of days on target). Attached: by-day, by-week and
// by-month CSVs. THROWS on failure so the job retries instead of marking
// the export as sent.
// ============================================
const PROGRESS_EMAIL_ACCENT = {
  yogat20: "#F97316",
  diabmukt: "#5B4FF7",
  mommyfit: "#E27BA3",
  slimfitter: "#4E4391",
};
const fmtNum = (n) =>
  n == null || Number.isNaN(Number(n)) ? "—" : Number(n).toLocaleString("en-US", { maximumFractionDigits: 1 });
const fmtDay = (key) =>
  new Date(`${key}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

const progressSummaryHtml = (summary, accent) => {
  if (!summary) return "";
  const { totalDays, daysLogged, daysOnTarget, trackers = [], periods = [] } = summary;
  const stat = (big, small) => `
    <td style="padding:12px 8px; text-align:center; background:#f9fafb; border-radius:10px;">
      <div style="font-size:22px; font-weight:bold; color:#111827;">${big}</div>
      <div style="font-size:12px; color:#6b7280;">${small}</div>
    </td>`;
  const trackerRows = trackers
    .map(
      (t) => `
      <tr>
        <td style="padding:8px 6px; border-bottom:1px solid #f3f4f6; font-size:13px; color:#374151;">
          <span style="display:inline-block; width:10px; height:10px; border-radius:5px; background:${/^#[0-9A-Fa-f]{6}$/.test(t.colorHex || "") ? t.colorHex : accent}; margin-right:6px;"></span>${escapeHtml(t.name)}
        </td>
        <td style="padding:8px 6px; border-bottom:1px solid #f3f4f6; font-size:13px; color:#111827; font-weight:bold; text-align:right; white-space:nowrap;">${t.avg == null ? "—" : `${fmtNum(t.avg)} ${escapeHtml(t.unit)}`}</td>
        <td style="padding:8px 6px; border-bottom:1px solid #f3f4f6; font-size:12px; color:#6b7280; text-align:right; white-space:nowrap;">${t.goal == null ? "—" : `${fmtNum(t.goal)} ${escapeHtml(t.unit)}`}</td>
        <td style="padding:8px 6px; border-bottom:1px solid #f3f4f6; font-size:12px; color:#6b7280; text-align:right; white-space:nowrap;">${t.daysLogged}${t.daysGoalMet == null ? "" : ` · ${t.daysGoalMet} met`}</td>
      </tr>`
    )
    .join("");
  const periodRows = periods
    .map((p) => {
      const w = pct(p.daysOnTarget, p.days);
      return `
      <tr>
        <td style="padding:6px 6px 6px 0; font-size:12px; color:#374151; white-space:nowrap; vertical-align:middle;">
          <strong>${escapeHtml(p.label)}</strong><br><span style="color:#9ca3af; font-size:11px;">${fmtDay(p.start)} – ${fmtDay(p.end)}</span>
        </td>
        <td style="padding:6px 0; width:55%; vertical-align:middle;">
          <div style="background:#e5e7eb; border-radius:6px; height:12px; width:100%;">
            <div style="background:#22c55e; border-radius:6px; height:12px; width:${w}%; font-size:0; line-height:0;">&nbsp;</div>
          </div>
        </td>
        <td style="padding:6px 0 6px 8px; font-size:12px; color:#6b7280; white-space:nowrap; text-align:right; vertical-align:middle;">${p.daysOnTarget}/${p.days} days</td>
      </tr>`;
    })
    .join("");

  return `
    <table role="presentation" width="100%" cellspacing="6" cellpadding="0" style="margin:16px 0;">
      <tr>
        ${stat(totalDays, "days in plan")}
        ${stat(daysLogged, "days logged")}
        ${stat(`${pct(daysOnTarget, totalDays)}%`, "days on target")}
      </tr>
    </table>
    ${
      trackers.length
        ? `<h3 style="font-size:15px; color:#111827; margin:20px 0 6px;">Your trackers</h3>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
      <tr>
        <th align="left" style="font-size:11px; color:#9ca3af; font-weight:normal; padding:0 6px 4px;">Tracker</th>
        <th align="right" style="font-size:11px; color:#9ca3af; font-weight:normal; padding:0 6px 4px;">Daily avg</th>
        <th align="right" style="font-size:11px; color:#9ca3af; font-weight:normal; padding:0 6px 4px;">Goal</th>
        <th align="right" style="font-size:11px; color:#9ca3af; font-weight:normal; padding:0 6px 4px;">Days logged</th>
      </tr>
      ${trackerRows}
    </table>`
        : ""
    }
    ${
      periods.length
        ? `<h3 style="font-size:15px; color:#111827; margin:22px 0 6px;">Days on target</h3>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${periodRows}</table>
    <p style="font-size:11px; color:#9ca3af; margin:6px 0 0;">A day is on target when at least half of that day's goals were met.</p>`
        : ""
    }`;
};

const sendProgressReportExportEmail = async ({
  to,
  recipientName,
  programName,
  programId,
  monthlyCsv,
  weeklyCsv,
  dailyCsv,
  summary,
}) => {
  const name = escapeHtml(recipientName || "there");
  const program = escapeHtml(programName || "your program");
  const accent = PROGRESS_EMAIL_ACCENT[programId] || "#f97316";
  const attachments = [
    ...(dailyCsv ? [{ filename: "progress-by-day.csv", content: dailyCsv }] : []),
    { filename: "progress-by-week.csv", content: weeklyCsv },
    { filename: "progress-by-month.csv", content: monthlyCsv },
  ];
  try {
    await sendRawEmail({
      to,
      subject: `Your ${programName || "program"} progress report`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color:#374151;">
          <h2 style="color: ${accent}; margin-bottom: 4px;">Your Progress Report</h2>
          <p>Hi ${name},</p>
          <p>Your <strong>${program}</strong> plan has ended, so in-app access to your progress report has closed. Here's a summary of your journey — your full day-by-day history is attached for your records.</p>
          ${progressSummaryHtml(summary, accent)}
          <p style="font-size:12px; color:#6b7280; margin-top:22px;">Attached: <strong>progress-by-day.csv</strong> (every day's values), <strong>progress-by-week.csv</strong> and <strong>progress-by-month.csv</strong> (averages). They open in Excel or Google Sheets.</p>
          <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">— The Zealtho Team</p>
        </div>
      `,
      attachments,
    });
  } catch (error) {
    console.error("Progress Report Export Email Error:", error.message);
    throw error; // let the job retry on its next run
  }
};

// ============================================
// 📢 BROADCAST MESSAGE (admin → customers/doctors of a program)
// `bodyHtml` is already sanitized by the caller (same pattern as
// Doctor.shortBio). `imagePath` (optional) — absolute path on disk to the
// uploaded image, embedded inline via a cid reference rather than a cold
// attachment, so it renders like the reference "Happy Diwali" email.
// THROWS on failure — the caller (bulk sender) decides what "failed" means
// per recipient and tallies it, rather than this silently swallowing it.
// ============================================
const sendBroadcastMessageEmail = async ({ to, title, bodyHtml, imagePath }) => {
  await sendRawEmail({
    to,
    subject: title,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="text-align:center; padding-bottom: 16px; border-bottom: 1px solid #e5e7eb; margin-bottom: 20px;">
          <span style="font-size: 20px; font-weight: 800; color: #f97316;">Zealtho</span>
        </div>
        ${imagePath ? `<img src="cid:broadcastImage" alt="" style="width: 100%; max-height: 280px; object-fit: cover; border-radius: 10px; display: block; margin-bottom: 20px;" />` : ""}
        <h2 style="color: #1f2937; margin: 0 0 16px;">${escapeHtml(title)}</h2>
        <div style="color: #374151; font-size: 14px; line-height: 1.6;">${bodyHtml}</div>
        <p style="color: #6b7280; font-size: 12px; margin-top: 30px; padding-top: 16px; border-top: 1px solid #e5e7eb;">— The Zealtho Team</p>
      </div>
    `,
    attachments: imagePath
      ? [{ filename: "image", path: imagePath, cid: "broadcastImage" }]
      : undefined,
  });
};

module.exports = sendEmail;
module.exports.sendRawEmail = sendRawEmail;
module.exports.sendWelcomeEmail = sendWelcomeEmail;
module.exports.sendAppointmentReminder24h = sendAppointmentReminder24h;
module.exports.sendAppointmentReminder1h = sendAppointmentReminder1h;
module.exports.sendRescheduleNotification = sendRescheduleNotification;
module.exports.sendMeetingLinkEmail = sendMeetingLinkEmail;
module.exports.sendPlanExpiryReminder = sendPlanExpiryReminder;
module.exports.sendBirthdayWish = sendBirthdayWish;
module.exports.sendAccountDeactivatedEmail = sendAccountDeactivatedEmail;
module.exports.sendAccountReactivatedEmail = sendAccountReactivatedEmail;
module.exports.sendEmailChangedByAdmin = sendEmailChangedByAdmin;
module.exports.sendProgressReportExportEmail = sendProgressReportExportEmail;
module.exports.sendBroadcastMessageEmail = sendBroadcastMessageEmail;
module.exports.sendTrialApprovedEmail = sendTrialApprovedEmail;
module.exports.sendTrialRejectedEmail = sendTrialRejectedEmail;
module.exports.sendTrialExpiryReminder = sendTrialExpiryReminder;
module.exports.sendTrialMessageEmail = sendTrialMessageEmail;