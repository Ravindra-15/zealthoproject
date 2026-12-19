/**
 * REMINDER SERVICE
 * Cron job — runs every 15 minutes.
 * Checks appointments starting in ~24h and ~1h, sends email reminders
 * to both user and doctor, and WhatsApp reminders to the customer. Uses
 * `reminded24hAt` / `reminded1hAt` flags
 * on Appointment to avoid duplicate sends.
 */

const cron = require("node-cron");
const Appointment = require("../models/Appointment");
const User = require("../models/User");
const Doctor = require("../models/Doctor");
const ProgramSubscription = require("../models/ProgramSubscription");
const Notification = require("../models/Notification");
const FreeConsultCard = require("../models/FreeConsultCard");
const {
    sendAppointmentReminder24h,
    sendAppointmentReminder1h,
    sendPlanExpiryReminder,
    sendBirthdayWish,
    sendProgressReportExportEmail,
    sendTrialExpiryReminder,
} = require("./email.service");
const { buildProgressExportCsvs } = require("./progressCsvExport.service");
const { sendHabitReminders } = require("./habitNotification.service");
const { purgeExpired } = require("./userTrash.service");
const { retryPendingMeetingLinks } = require("./meetingLink.service");
const { autoCompleteFinishedAppointments } = require("./appointmentAutoComplete.service");
const { sendTrialNotifications } = require("./trialNotification.service");
const { sendWhatsApp } = require("./whatsapp.service");
const { customerWhatsAppTo } = require("../utils/whatsappRecipient");
const { formatInZone, DEFAULT_TIMEZONE } = require("../utils/timezone");

// 🎥 the join link goes into reminders only once it has been sent
const sentLinkOf = (apt) => (apt.meetingLinkSentAt && apt.meetingLink) || "";

const sendAppointmentReminderWhatsApp = async ({ user, doctor, appointment, hoursBefore }) => {
    const to = customerWhatsAppTo(user);
    if (!to) return { status: "skipped" };

    const firstName = String(user.fullName || user.nickName || "there").trim().split(/\s+/)[0];
    const doctorName = doctor?.fullName || appointment.doctorName || "your doctor";
    const time = formatInZone(appointment.scheduledAt, user.timezone || DEFAULT_TIMEZONE);
    const when = hoursBefore === 24 ? `tomorrow at ${time}` : `in about 1 hour, at ${time}`;
    const link = sentLinkOf(appointment);
    const body = [
        `Hi ${firstName}, reminder: your Zealtho consultation with ${doctorName} is ${when}.`,
        link ? `Join the video call: ${link}` : "",
    ].filter(Boolean).join("\n\n");

    return sendWhatsApp({
        to,
        event: `appointment_reminder_${hoursBefore}h`,
        body,
    });
};

// 🗑️ users in Trash or deleted get no reminders / wishes / reports
const isRemovedUser = (u) => !!(u && (u.trashedAt || u.deletedAt));

const programDisplayNames = {
    yogat20: "Yoga T20",
    diabmukt: "Diabmukt",
    mommyfit: "MommyFit",
    slimfitter: "Slimfitter",
};

// ============================================
// 🔍 FIND + SEND 24-HOUR REMINDERS
// ============================================
const send24hReminders = async () => {
    const now = new Date();
    // Window: appointments starting between 23h and 25h from now
    const windowStart = new Date(now.getTime() + 23 * 60 * 60 * 1000);
    const windowEnd = new Date(now.getTime() + 25 * 60 * 60 * 1000);

    //     //For testing
    // const windowStart = new Date(now.getTime());
    // const windowEnd = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    const appointments = await Appointment.find({
        status: { $in: ["pending", "confirmed"] },
        scheduledAt: { $gte: windowStart, $lte: windowEnd },
        reminded24hAt: null,
    }).lean();

    for (const apt of appointments) {
        try {
            const [user, doctor] = await Promise.all([
                User.findById(apt.user)
                    .select("email fullName nickName timezone trashedAt deletedAt whatsappNumber whatsapp phone countryCode")
                    .lean(),
                Doctor.findById(apt.doctor).select("personalEmail fullName timezone").lean(),
            ]);

            // 📧 Send to user (rendered in their own zone)
            if (user?.email && !isRemovedUser(user)) {
                await sendAppointmentReminder24h({
                    to: user.email,
                    recipientName: user.fullName || user.nickName || "there",
                    otherPartyName: apt.doctorName,
                    scheduledAt: apt.scheduledAt,
                    isDoctor: false,
                    timezone: user.timezone,
                    meetingLink: sentLinkOf(apt),
                    durationMinutes: apt.durationMinutes,
                });
            }

            if (user && !isRemovedUser(user)) {
                const whatsapp = await sendAppointmentReminderWhatsApp({
                    user,
                    doctor,
                    appointment: apt,
                    hoursBefore: 24,
                });
                if (whatsapp.status === "failed") {
                    console.error(`[REMINDER 24h WHATSAPP ERROR] ${apt._id}:`, whatsapp.error);
                }
            }

            // 📧 Send to doctor (rendered in their own zone)
            if (doctor?.personalEmail) {
                await sendAppointmentReminder24h({
                    to: doctor.personalEmail,
                    recipientName: doctor.fullName || "Doctor",
                    otherPartyName: apt.patientName,
                    scheduledAt: apt.scheduledAt,
                    isDoctor: true,
                    timezone: doctor.timezone,
                    meetingLink: sentLinkOf(apt),
                    durationMinutes: apt.durationMinutes,
                });
            }

            // ✅ Mark sent
            await Appointment.findByIdAndUpdate(apt._id, { reminded24hAt: new Date() });
            console.log(`[REMINDER 24h] Sent for appointment ${apt._id}`);
        } catch (err) {
            console.error(`[REMINDER 24h ERROR] ${apt._id}:`, err.message);
        }
    }
};

// ============================================
// 🔍 FIND + SEND 1-HOUR REMINDERS
// ============================================
const send1hReminders = async () => {
    const now = new Date();
    // console.log("[DEBUG] send1hReminders called at:", now.toISOString());
    // Window: appointments starting between 45min and 75min from now
    const windowStart = new Date(now.getTime() + 45 * 60 * 1000);
    const windowEnd = new Date(now.getTime() + 75 * 60 * 1000);

    // //Testing Purpose -> Uncomment next two lines and Comment above two lines then move to server.js -> uncomment the temp setTimeout block
    // const windowStart = new Date(now.getTime());
    // const windowEnd = new Date(now.getTime() + 24 * 60 * 60 * 1000);


    const appointments = await Appointment.find({
        status: { $in: ["pending", "confirmed"] },
        scheduledAt: { $gte: windowStart, $lte: windowEnd },
        reminded1hAt: null,
    }).lean();
    // console.log("[DEBUG] Found appointments:", appointments.length);

    for (const apt of appointments) {
        // console.log("[DEBUG] Processing appointment:", apt._id, "scheduledAt:", apt.scheduledAt);
        try {
            const [user, doctor] = await Promise.all([
                User.findById(apt.user)
                    .select("email fullName nickName timezone trashedAt deletedAt whatsappNumber whatsapp phone countryCode")
                    .lean(),
                Doctor.findById(apt.doctor).select("personalEmail fullName timezone").lean(),
            ]);

            if (user?.email && !isRemovedUser(user)) {
                await sendAppointmentReminder1h({
                    to: user.email,
                    recipientName: user.fullName || user.nickName || "there",
                    otherPartyName: apt.doctorName,
                    scheduledAt: apt.scheduledAt,
                    isDoctor: false,
                    timezone: user.timezone,
                    meetingLink: sentLinkOf(apt),
                    durationMinutes: apt.durationMinutes,
                });
            }

            if (user && !isRemovedUser(user)) {
                const whatsapp = await sendAppointmentReminderWhatsApp({
                    user,
                    doctor,
                    appointment: apt,
                    hoursBefore: 1,
                });
                if (whatsapp.status === "failed") {
                    console.error(`[REMINDER 1h WHATSAPP ERROR] ${apt._id}:`, whatsapp.error);
                }
            }

            if (doctor?.personalEmail) {
                await sendAppointmentReminder1h({
                    to: doctor.personalEmail,
                    recipientName: doctor.fullName || "Doctor",
                    otherPartyName: apt.patientName,
                    scheduledAt: apt.scheduledAt,
                    isDoctor: true,
                    timezone: doctor.timezone,
                    meetingLink: sentLinkOf(apt),
                    durationMinutes: apt.durationMinutes,
                });
            }

            await Appointment.findByIdAndUpdate(apt._id, { reminded1hAt: new Date() });
            console.log(`[REMINDER 1h] Sent for appointment ${apt._id}`);
        } catch (err) {
            console.error(`[REMINDER 1h ERROR] ${apt._id}:`, err.message);
        }
    }
};

// ============================================
// 🔔 FIND + SEND PLAN-EXPIRY REMINDERS (last 7 days, once per day)
// ============================================
const sendPlanExpiryReminders = async () => {
    const now = new Date();
    // Active subs that end within the next 7 days (and haven't ended yet)
    const windowEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const todayKey = now.toISOString().slice(0, 10); // "YYYY-MM-DD" (UTC)

    const subs = await ProgramSubscription.find({
        purchasedByRole: "customer",
        status: "active",
        isTrial: { $ne: true }, // trials get their own reminder copy — see sendTrialExpiryReminders
        endDate: { $gt: now, $lte: windowEnd },
    }).lean();

    for (const sub of subs) {
        try {
            // Skip if already notified today (one email + one notification per calendar day)
            if (sub.lastExpiryNotifiedOn === todayKey) continue;

            const user = await User.findById(sub.customer)
                .select("email fullName nickName timezone trashedAt deletedAt")
                .lean();
            if (!user || isRemovedUser(user)) continue;

            const msLeft = new Date(sub.endDate).getTime() - now.getTime();
            const daysLeft = Math.max(0, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
            const programName = sub.programName || programDisplayNames[sub.programId] || "your program";

            // 📧 Email
            if (user.email) {
                await sendPlanExpiryReminder({
                    to: user.email,
                    recipientName: user.fullName || user.nickName || "there",
                    programName,
                    endDate: sub.endDate,
                    daysLeft,
                    timezone: user.timezone,
                });
            }

            // 🔔 In-app notification (redirects to billing/renewal on click)
            const dayLabel = daysLeft <= 1 ? (daysLeft === 1 ? "in 1 day" : "today") : `in ${daysLeft} days`;
            await Notification.create({
                userId: sub.customer,
                userType: "customer",
                type: "plan_expiring",
                title: "Plan Expiring Soon",
                body: `Your ${programName} plan expires ${dayLabel}. Renew now to keep your access.`,
                metadata: { programId: sub.programId, link: "/my-plans-and-billings" },
            });

            // ✅ Mark notified for today
            await ProgramSubscription.findByIdAndUpdate(sub._id, {
                lastExpiryNotifiedOn: todayKey,
            });
            console.log(`[PLAN EXPIRY] Notified user ${sub.customer} for ${sub.programId} (${daysLeft}d left)`);
        } catch (err) {
            console.error(`[PLAN EXPIRY ERROR] ${sub._id}:`, err.message);
        }
    }
};

// ============================================
// 🔔 FIND + SEND FREE-TRIAL-EXPIRY REMINDERS (YogaT20, last 3 days)
// Separate from sendPlanExpiryReminders — a 14-day trial needs its own
// "upgrade now" copy, not the regular "renew now" billing-page copy.
// ============================================
const sendTrialExpiryReminders = async () => {
    const now = new Date();
    const windowEnd = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
    const todayKey = now.toISOString().slice(0, 10);

    const subs = await ProgramSubscription.find({
        purchasedByRole: "customer",
        status: "active",
        isTrial: true,
        endDate: { $gt: now, $lte: windowEnd },
    }).lean();

    for (const sub of subs) {
        try {
            if (sub.lastExpiryNotifiedOn === todayKey) continue;

            const user = await User.findById(sub.customer)
                .select("email fullName nickName trashedAt deletedAt")
                .lean();
            if (!user || isRemovedUser(user)) continue;

            const msLeft = new Date(sub.endDate).getTime() - now.getTime();
            const daysLeft = Math.max(0, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));

            if (user.email) {
                await sendTrialExpiryReminder({
                    to: user.email,
                    recipientName: user.fullName || user.nickName || "there",
                    daysLeft,
                });
            }

            const dayLabel = daysLeft <= 1 ? (daysLeft === 1 ? "in 1 day" : "today") : `in ${daysLeft} days`;
            await Notification.create({
                userId: sub.customer,
                userType: "customer",
                type: "plan_expiring",
                title: "Free Trial Ending Soon",
                body: `Your free YogaT20 trial ends ${dayLabel}. Upgrade now to keep your access.`,
                metadata: { programId: sub.programId, link: "/programs/yogat20/tenure" },
            });

            await ProgramSubscription.findByIdAndUpdate(sub._id, {
                lastExpiryNotifiedOn: todayKey,
            });
            console.log(`[TRIAL EXPIRY] Notified user ${sub.customer} (${daysLeft}d left)`);
        } catch (err) {
            console.error(`[TRIAL EXPIRY ERROR] ${sub._id}:`, err.message);
        }
    }
};

// ============================================
// 📤 SEND PROGRESS REPORT CSV EXPORT (once per subscription, at expiry)
// Per the client spec: once a plan ends, the user loses access to their
// in-app progress report, so they're emailed a full CSV export instead —
// by month and by week. Fires once endDate has passed, gated by
// `progressCsvSentAt` so a subscription is never exported twice. If the
// email fails it is NOT marked sent, so the next run (15 min) retries it.
// ============================================
const sendProgressReportExports = async () => {
    const now = new Date();

    const subs = await ProgramSubscription.find({
        purchasedByRole: "customer",
        isTrial: { $ne: true }, // a 14-day trial doesn't warrant a full progress-report export
        endDate: { $lte: now },
        progressCsvSentAt: null,
    }).lean();

    for (const sub of subs) {
        try {
            const user = await User.findById(sub.customer)
                .select("email fullName nickName trashedAt deletedAt")
                .lean();

            // No email to send to (or the account is in Trash / deleted) —
            // still mark it done so we don't retry forever.
            if (!user?.email || isRemovedUser(user)) {
                await ProgramSubscription.findByIdAndUpdate(sub._id, {
                    progressCsvSentAt: new Date(),
                });
                continue;
            }

            const { monthlyCsv, weeklyCsv, dailyCsv, summary } = await buildProgressExportCsvs({
                userId: sub.customer,
                programId: sub.programId,
                startDate: sub.startDate,
                endDate: sub.endDate,
                pricingType: sub.pricingType,
            });

            const programName = sub.programName || programDisplayNames[sub.programId] || "your program";

            await sendProgressReportExportEmail({
                to: user.email,
                recipientName: user.fullName || user.nickName || "there",
                programName,
                programId: sub.programId,
                monthlyCsv,
                weeklyCsv,
                dailyCsv,
                summary,
            });

            await ProgramSubscription.findByIdAndUpdate(sub._id, {
                progressCsvSentAt: new Date(),
            });
            console.log(`[PROGRESS EXPORT] Sent CSV to ${user.email} for ${sub.programId}`);
        } catch (err) {
            console.error(`[PROGRESS EXPORT ERROR] ${sub._id}:`, err.message);
        }
    }
};

// ============================================
// 🎂 FIND + SEND BIRTHDAY WISHES (once per year per user)
// ============================================
const sendBirthdayWishes = async () => {
    const now = new Date();
    const todayMonth = now.getUTCMonth() + 1; // 1-12
    const todayDay = now.getUTCDate();        // 1-31
    const yearKey = String(now.getUTCFullYear()); // dedup: one wish per year

    // Customers with a date of birth set, not yet wished this year
    const users = await User.find({
        dob: { $ne: null },
        trashedAt: null,
        deletedAt: null,
        $or: [
            { lastBirthdayWishOn: { $ne: yearKey } },
            { lastBirthdayWishOn: null },
        ],
    })
        .select("email fullName nickName dob lastBirthdayWishOn")
        .lean();

    for (const user of users) {
        try {
            const dob = new Date(user.dob);
            if (isNaN(dob.getTime())) continue;

            // Match on month + day (UTC)
            if (dob.getUTCMonth() + 1 !== todayMonth || dob.getUTCDate() !== todayDay) {
                continue;
            }

            const recipientName = user.fullName || user.nickName || "there";

            // 📧 Email
            if (user.email) {
                await sendBirthdayWish({ to: user.email, recipientName });
            }

            // 🔔 In-app notification
            await Notification.create({
                userId: user._id,
                userType: "customer",
                type: "birthday",
                title: "Happy Birthday! 🎂",
                body: `Wishing you a wonderful birthday, ${recipientName}! Here's to another year of health and happiness.`,
                metadata: {},
            });

            // 📲 WHATSAPP (future): add a single sendBirthdayWhatsApp(...) call here.
            // The dedup + birthday-match logic above already gates it to once/year.

            // ✅ Mark wished for this year
            await User.findByIdAndUpdate(user._id, { lastBirthdayWishOn: yearKey });
            console.log(`[BIRTHDAY] Wished user ${user._id} for ${yearKey}`);
        } catch (err) {
            console.error(`[BIRTHDAY ERROR] ${user._id}:`, err.message);
        }
    }
};

// ============================================
// 🎁 EXPIRE FREE-CONSULT CARDS + REMIND BEFORE EXPIRY
// ============================================
const processFreeConsultCards = async () => {
    const now = new Date();
    const todayKey = now.toISOString().slice(0, 10); // dedup reminder once/day

    // 1️⃣ Expire any available card whose window has fully passed
    try {
        await FreeConsultCard.updateMany(
            { status: "available", validUntil: { $lte: now } },
            { $set: { status: "expired" } }
        );
    } catch (err) {
        console.error("[CARD EXPIRE ERROR]:", err.message);
    }

    // 2️⃣ Remind users with an available card expiring within 48h (once per day per card)
    try {
        const soon = new Date(now.getTime() + 48 * 60 * 60 * 1000);
        const expiringCards = await FreeConsultCard.find({
            status: "available",
            validFrom: { $lte: now },     // already active
            validUntil: { $gt: now, $lte: soon }, // ends within 48h
            lastRemindedOn: { $ne: todayKey },
        }).lean();

        for (const card of expiringCards) {
            try {
                const programName = programDisplayNames[card.programId] || "your program";
                await Notification.create({
                    userId: card.user,
                    userType: "customer",
                    type: "general",
                    title: "Free Consultation Expiring Soon 🩺",
                    body: `Your free ${programName} doctor consultation expires soon. Book it before it's gone!`,
                    metadata: { programId: card.programId, link: "/book-doctor" },
                });
                await FreeConsultCard.findByIdAndUpdate(card._id, {
                    lastRemindedOn: todayKey,
                });
            } catch (err) {
                console.error(`[CARD REMIND ERROR] ${card._id}:`, err.message);
            }
        }
    } catch (err) {
        console.error("[CARD REMIND QUERY ERROR]:", err.message);
    }
};

// ============================================
// ⏰ CRON STARTER — call this from server.js
// ============================================
const startReminderCron = () => {
    // Runs every 15 minutes
    cron.schedule("*/15 * * * *", async () => {
        console.log("[REMINDER CRON] Running...");
        await send24hReminders();
        await send1hReminders();
        await sendPlanExpiryReminders();
        // 🆓 free-trial nudges, key-day reminders, trial ended / available
        // again (replaces the old last-3-days sendTrialExpiryReminders)
        try {
            const t = await sendTrialNotifications();
            if (t.running || t.ended || t.eligible) console.log(`[TRIAL NOTIFY] running:${t.running} ended:${t.ended} eligible:${t.eligible}`);
        } catch (err) {
            console.error("[TRIAL NOTIFY ERROR]:", err.message);
        }
        await sendProgressReportExports();
        await sendBirthdayWishes();
        await processFreeConsultCards();
        // 🎥 auto meeting links that failed at booking → try again
        try {
            const sent = await retryPendingMeetingLinks();
            if (sent) console.log(`[MEETING LINK] retry sent ${sent} link(s)`);
        } catch (err) {
            console.error("[MEETING LINK RETRY ERROR]:", err.message);
        }
        // ✅ time ended + nobody pressed "Mark Complete" → complete it
        try {
            const done = await autoCompleteFinishedAppointments();
            if (done) console.log(`[AUTO COMPLETE] completed ${done} appointment(s)`);
        } catch (err) {
            console.error("[AUTO COMPLETE ERROR]:", err.message);
        }
        // 🗑️ users in Trash for 30 days → deleted permanently (personal details only)
        try {
            const purged = await purgeExpired();
            if (purged) console.log(`[USER TRASH] deleted ${purged} user(s) after 30 days in Trash`);
        } catch (err) {
            console.error("[USER TRASH PURGE ERROR]:", err.message);
        }
        // 🌙 8 PM (member's timezone) "log today's habits" — in-app only
        try {
            const { sent } = await sendHabitReminders();
            if (sent) console.log(`[HABIT REMINDER] sent ${sent}`);
        } catch (err) {
            console.error("[HABIT REMINDER ERROR]:", err.message);
        }
    });

    console.log("✅ Reminder cron scheduled (every 15 mins)");
};

module.exports = { startReminderCron, send24hReminders, send1hReminders, sendPlanExpiryReminders, sendTrialExpiryReminders, sendProgressReportExports, sendBirthdayWishes, processFreeConsultCards };
