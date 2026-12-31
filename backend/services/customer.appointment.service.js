/**
 * CUSTOMER MODULE — Appointment Service
 *
 * Business logic for customer-facing booking flow:
 *  - createBooking: atomic slot validation + Appointment creation (Pattern B)
 *  - listMyAppointments: upcoming/past/all buckets
 *  - getMyAppointmentById: single appointment with doctor snapshot
 * Payment handled by isolated payment service (mock now, gateway later).
 */
const Notification = require("../models/Notification");
const { attachPendingReports, reportsByAppointment } = require("./medicalReport.service");

const mongoose = require("mongoose");
const Doctor = require("../models/Doctor");
const User = require("../models/User");
const Appointment = require("../models/Appointment");
const AvailabilityTemplate = require("../models/AvailabilityTemplate");
const TimeOff = require("../models/TimeOff");
const {
  SLOT_DURATION_MINUTES,
  generateSlotStartTimes,
} = require("../utils/availabilityConstants");
const {
  getZonedHHMM,
  getZonedDayOfWeek,
  formatInZone,
  isValidTimezone,
  DEFAULT_TIMEZONE,
} = require("../utils/timezone");
const paymentService = require("./payment.service");
const paypal = require("../utils/paypal.util");
const PaymentTransaction = require("../models/PaymentTransaction");
const {
  completeCheckout,
  refundTransaction,
  markCompleted,
  isDuplicateKeyError,
} = require("./paypalPayment.service");
const Consultation = require("../models/Consultation");
const FreeConsultCard = require("../models/FreeConsultCard");
const { resolveCustomerCurrency } = require("../utils/resolveCustomerCurrency.util");
const { MAX_RESCHEDULE_COUNT, isWithinRescheduleCutoff } = require("../utils/reschedulePolicy");
const PatientCase = require("../models/PatientCase");
const meetingLinkService = require("./meetingLink.service");
const {
  resolveBookingCase,
  createCaseForAppointment,
  caseInfoFor,
  caseLabel,
  titleFromNotes,
  notifyFollowUpAvailable,
} = require("./patientCase.service");

// 🗂️ " (Case 2 · Fever — follow-up)" for notification texts
const caseSuffix = (c, visitType) =>
  c ? ` (${caseLabel(c)} — ${visitType === "follow_up" ? "follow-up" : "new case"})` : "";
// ============================================
// 💰 BOOKING FEE — the real fee now comes from the admin's country price
// list (consultationPricing.service → feeForUser). This is only the
// fallback for a PayPal transaction that somehow has no amount.
// ============================================
const BOOKING_FEE = 20;
const BOOKING_CURRENCY = "USD";

// ============================================
// 🛡️ HELPER — verify a slot is still available (atomic safety net)
// ============================================
const isSlotStillAvailable = async ({ doctorId, slotStart, slotEnd, dayOfWeek, timezone = DEFAULT_TIMEZONE }) => {
  // 1. Doctor must be open for this slot in their template
  const template = await AvailabilityTemplate.findOne({ doctor: doctorId }).lean();
  if (!template) return false;

  const dayConfig = template.weekly?.find((d) => d.dayOfWeek === dayOfWeek);
  if (!dayConfig) return false;

  // 🌍 Recover the "HH:MM" this instant represents in the DOCTOR's own
  // zone (their template is keyed by their own local wall-clock time).
  const slotKey = getZonedHHMM(slotStart, timezone);
  if (!dayConfig.slots.includes(slotKey)) return false;

  // 2. No time-off overlap
  const blocked = await TimeOff.findOne({
    doctor: doctorId,
    startsAt: { $lt: slotEnd },
    endsAt: { $gt: slotStart },
  }).lean();
  if (blocked) return false;

  // 3. No existing booking overlap
  const taken = await Appointment.findOne({
    doctor: doctorId,
    status: { $in: ["pending", "confirmed", "completed"] },
    scheduledAt: { $lt: slotEnd },
    // ⚠️ Approximation: assumes durationMinutes fits SLOT_DURATION_MINUTES
    // For mixed durations, add an explicit endsAt field on Appointment in future
    $expr: {
      $gt: [
        {
          $add: [
            "$scheduledAt",
            { $multiply: ["$durationMinutes", 60 * 1000] },
          ],
        },
        slotStart,
      ],
    },
  }).lean();
  if (taken) return false;

  return true;
};

// ============================================
// 🛡️ HELPER — does the USER already have an appointment overlapping this time?
// (across ALL doctors). Optionally exclude one appointment (for reschedule).
// ============================================
const userHasConflictingAppointment = async ({ userId, slotStart, slotEnd, excludeAppointmentId = null }) => {
  const query = {
    user: userId,
    status: { $in: ["pending", "confirmed"] },
    scheduledAt: { $lt: slotEnd },
    $expr: {
      $gt: [
        { $add: ["$scheduledAt", { $multiply: ["$durationMinutes", 60 * 1000] }] },
        slotStart,
      ],
    },
  };
  if (excludeAppointmentId) {
    query._id = { $ne: excludeAppointmentId };
  }
  const existing = await Appointment.findOne(query).lean();
  return !!existing;
};

// ============================================
// 📝 CREATE BOOKING (atomic — Pattern B)
// ============================================
/**
 * Creates an appointment after:
 *   1. Validating doctor exists + active + profile complete
 *   2. Validating slot is still available (anti-double-booking)
 *   3. Charging payment via isolated payment service
 *   4. Creating Appointment with payment status flipped to paid
 *
 * @returns { appointment, paymentResult } | { error }
 */
/**
 * STEPS 1–3 of booking — validate user/doctor/slot, shared by both the
 * original (mock-charge) booking path and the PayPal order-create/capture
 * paths, so there's exactly one place that decides "is this bookable".
 * @returns {Promise<{error}|{user, doctor, doctorTimezone, slotStart, slotEnd, dayOfWeek}>}
 */
const validateBookingSlot = async ({ userId, doctorId, scheduledAt, viewerTimezone = null, platform = "" }) => {
  // ============================================
  // STEP 1 — Validate user + doctor
  // ============================================

  const [user, doctor] = await Promise.all([
    // countryIso → the customer's receipt currency (resolveCustomerCurrency);
    // without it every booking was frozen as USD.
    User.findById(userId).select("fullName nickName isActive timezone country countryIso").lean(),
    Doctor.findOne({
      _id: doctorId,
      isActive: true,
      isProfileComplete: true,
    })
      .select("fullName timezone programs")
      .lean(),
  ]);

  if (!user || !user.isActive) {
    return { error: { status: 403, message: "Account inactive" } };
  }
  if (!doctor) {
    return { error: { status: 404, message: "Doctor not available" } };
  }
  // 🏥 the admin may have taken this doctor off this program
  if (!require("./customer.doctor.service").isInProgram(doctor, platform)) {
    return { error: { status: 404, message: "This doctor isn't available in this program any more. Please choose another doctor." } };
  }
  // 🧘 Yoga T20: paid plan only; from 1 month after it starts to its end date
  if (platform === "yogat20") {
    const slot = new Date(scheduledAt);
    if (!Number.isNaN(slot.getTime())) {
      const { checkYogaSlot, checkYogaAdvanceLimit } = require("./yogaBookingWindow.service");
      const blocked = await checkYogaSlot(userId, slot, new Date(slot.getTime() + SLOT_DURATION_MINUTES * 60 * 1000));
      if (blocked) return { error: blocked };
      // ⏩ before consultations open, only the first one can be booked ahead
      // (new bookings only — reschedules don't come through here)
      const limited = await checkYogaAdvanceLimit(userId);
      if (limited) return { error: limited };
    }
  }

  const doctorTimezone = doctor.timezone || DEFAULT_TIMEZONE;

  // 🌍 Opportunistically sync the patient's live browser-detected zone onto
  // their profile, so future reminder/confirmation emails render correctly
  // without needing a dedicated settings screen. Best-effort — never blocks
  // or fails the booking.
  if (viewerTimezone && viewerTimezone !== user.timezone && isValidTimezone(viewerTimezone)) {
    try {
      await User.findByIdAndUpdate(userId, { timezone: viewerTimezone });
      user.timezone = viewerTimezone; // keep in-memory copy in sync for the notification below
    } catch (err) {
      console.log("TIMEZONE SYNC ERROR:", err.message);
    }
  }

  // ============================================
  // STEP 2 — Validate slot timing
  // ============================================
  const slotStart = new Date(scheduledAt);
  if (isNaN(slotStart.getTime())) {
    return { error: { status: 400, message: "Invalid scheduledAt" } };
  }

  // Must align to a valid slot boundary (e.g., 09:00, 09:30, etc.) — checked
  // in the DOCTOR's own zone, since that's whose wall-clock grid this is.
  const validSlots = generateSlotStartTimes();
  const slotKey = getZonedHHMM(slotStart, doctorTimezone);
  if (!validSlots.includes(slotKey)) {
    return {
      error: {
        status: 400,
        message: `Slot must align to ${SLOT_DURATION_MINUTES}-min grid`,
      },
    };
  }

  if (slotStart < new Date()) {
    return { error: { status: 400, message: "Cannot book in the past" } };
  }

  const slotEnd = new Date(slotStart.getTime() + SLOT_DURATION_MINUTES * 60000);
  const dayOfWeek = getZonedDayOfWeek(slotStart, doctorTimezone);

  // ============================================
  // STEP 2.5 — Block double-booking by the SAME USER at this time (any doctor)
  // ============================================
  const userBusy = await userHasConflictingAppointment({
    userId,
    slotStart,
    slotEnd,
  });
  if (userBusy) {
    return {
      error: {
        status: 409,
        message: "You already have an appointment at this time. Please check your appointments.",
        code: "USER_TIME_CONFLICT",
      },
    };
  }

  // ============================================
  // STEP 3 — Atomic availability check
  // ============================================
  const stillFree = await isSlotStillAvailable({
    doctorId,
    slotStart,
    slotEnd,
    dayOfWeek,
    timezone: doctorTimezone,
  });
  if (!stillFree) {
    return {
      error: {
        status: 409,
        message: "This slot is no longer available. Please pick another.",
      },
    };
  }

  return { user, doctor, doctorTimezone, slotStart, slotEnd, dayOfWeek };
};

const createBooking = async ({ userId, doctorId, scheduledAt, notes = "", platform = "zealtho", viewerTimezone = null, reportIds = [], caseId = null, caseTitle = "" }) => {
  const validated = await validateBookingSlot({ userId, doctorId, scheduledAt, viewerTimezone, platform });
  if (validated.error) return validated;
  const { user, doctor, doctorTimezone, slotStart, slotEnd, dayOfWeek } = validated;

  // 🗂️ New problem (new case) or a follow-up in an existing case — checked
  // before anything is spent. Its price: new-appointment or follow-up.
  const caseChoice = await resolveBookingCase({ userId, user, caseId, caseTitle, notes });
  if (caseChoice.error) return caseChoice;

  // 💵 This patient's fee (USD) from the admin's country price list, plus
  // the amount they saw in their own currency (e.g. ₹999)
  const priced = caseChoice.priced;
  const bookingFee = priced.fee;

  // ============================================
  // STEP 4 — Use plan free consult → cancel credit → charge payment
  // ============================================
  let paymentResult;
  let usedFreeCredit = false;     // cancel credit (existing behavior)
  let usedPlanConsult = false;    // plan free consult (new)

  // Re-fetch fresh user to check cancel credits (avoid race conditions)
  const freshUser = await User.findById(userId).select(
    "freeAppointmentCredits planFreeConsults"
  );

  // 🎁 1st priority — a currently-VALID free-consult CARD for THIS program.
  // Pick the earliest-expiring available card whose window covers now.
  const nowForCard = new Date();
  let consumedCard = null;
  // 🧘 Yoga T20: the card must be valid for the APPOINTMENT date
  const cardQuery =
    platform === "yogat20"
      ? require("./yogaBookingWindow.service").cardForSlotQuery(userId, slotStart, nowForCard)
      : { user: userId, programId: platform, status: "available", validFrom: { $lte: nowForCard }, validUntil: { $gt: nowForCard } };
  const validCard = await FreeConsultCard.findOne(cardQuery).sort({ validUntil: 1, cardIndex: 1 });

  if (validCard) {
    // 🎁 Plan free consultation card for THIS program
    usedPlanConsult = true;
    consumedCard = validCard;
    paymentResult = {
      success: true,
      transactionId: `plan_consult_${Date.now()}`,
      amount: bookingFee,
      currency: BOOKING_CURRENCY,
      method: "plan_free_consult",
    };
    // mark the card booked (appointment id attached after creation)
    validCard.status = "booked";
    await validCard.save();
  } else if (freshUser?.freeAppointmentCredits > 0) {
    // 🎁 2nd priority — cancel credit (existing behavior, unchanged)
    usedFreeCredit = true;
    paymentResult = {
      success: true,
      transactionId: `free_credit_${Date.now()}`,
      amount: bookingFee,
      currency: BOOKING_CURRENCY,
      method: "free_credit",
    };
    freshUser.freeAppointmentCredits -= 1;
    await freshUser.save();
  } else {
    // 💳 Charge payment normally
    paymentResult = await paymentService.charge({
      userId,
      amount: bookingFee,
      currency: BOOKING_CURRENCY,
      description: `Consultation with ${doctor.fullName}`,
      metadata: { doctorId, scheduledAt: slotStart.toISOString() },
    });

    if (!paymentResult.success) {
      // In PayPal mode this path only means "use PayPal checkout" — no real
      // charge was attempted, so don't tell the user a payment failed.
      if (paymentService.PAYMENT_MODE !== "paypal") {
        try {
          await Notification.create({
            userId,
            type: "payment_failed",
            title: "Payment Failed",
            body: `Your payment for the $${bookingFee} consultation with ${doctor.fullName} failed. Please update your payment method and try again.`,
            metadata: { doctorId },
          });
        } catch (err) { }
      }
      return {
        error: {
          status: 402,
          code: paymentService.PAYMENT_MODE === "paypal" ? "PAYPAL_REQUIRED" : undefined,
          message: paymentResult.message || "Payment failed",
        },
      };
    }
  }

  // ============================================
  // STEP 5 — Create appointment
  // ============================================
  // ⚠️ Re-check slot availability ONE MORE TIME (mitigates the race window
  // between availability check and payment). If race lost, refund.
  const stillFreeAfterPayment = await isSlotStillAvailable({
    doctorId,
    slotStart,
    slotEnd,
    dayOfWeek,
    timezone: doctorTimezone,
  });

 if (!stillFreeAfterPayment) {
    // 💸 Refund — slot was taken during payment processing
    await paymentService.refund({
      transactionId: paymentResult.transactionId,
      amount: bookingFee,
      reason: "Slot taken during payment",
    });
    // ♻️ restore the consumed card so the user doesn't lose it
    if (consumedCard) {
      try {
        consumedCard.status = "available";
        consumedCard.appointment = null;
        await consumedCard.save();
      } catch (err) {
        console.log("CARD RESTORE ERROR:", err.message);
      }
    }
    return {
      error: {
        status: 409,
        message: "Slot was just taken. You've been refunded.",
      },
    };
  }

  // 🌍 Resolve the customer's display currency + freeze today's rate, so
  // their receipt always shows what they actually saw/paid — the real
  // settlement stays BOOKING_CURRENCY (USD) regardless of this.
  // 💱 the currency / rate / amount the patient saw at checkout
  const { currency: displayCurrency, fxRate: fxRateAtPurchase, localFee } = priced;

  const appointment = await Appointment.create({
    user: userId,
    doctor: doctorId,
    patientName: user.fullName || user.nickName || "Patient",
    doctorName: doctor.fullName,
    platform,
    scheduledAt: slotStart,
    durationMinutes: SLOT_DURATION_MINUTES,
    fee: bookingFee,  // country price — doctor still receives it when a credit/plan card covers it
    paidWithCredit: usedFreeCredit || usedPlanConsult,
    paidWithPlanCredit: usedPlanConsult, // tags plan-funded free consults
    currency: displayCurrency,
    fxRateAtPurchase,
    localFee,
    paymentStatus: "paid",
    status: "confirmed",
    notes,
    case: caseChoice.caseDoc?._id || null,
    visitType: caseChoice.visitType,
    followUpPriced: caseChoice.followUpPriced,
  });

  // 🗂️ new problem → its case (Case N)
  const bookedCase = caseChoice.caseDoc ||
    (await createCaseForAppointment({ appointmentId: appointment._id, userId, platform, newCase: caseChoice.newCase }));
  if (bookedCase) appointment.case = bookedCase._id;

  // 🔗 bind the consumed card to this appointment
  if (consumedCard) {
    try {
      consumedCard.appointment = appointment._id;
      await consumedCard.save();
    } catch (err) {
      console.log("CARD-APPOINTMENT BIND ERROR:", err.message);
    }
  }


  // 📄 attach reports uploaded at checkout (best-effort)
  await attachPendingReports({ userId, appointmentId: appointment._id, reportIds });

  // 🔔 Customer notification
  try {
    await Notification.create({
      userId: userId,
      type: "appointment_confirmed",
      title: "Appointment Confirmed",
      body: `Your consultation with ${doctor.fullName} has been confirmed for ${formatInZone(slotStart, user.timezone || DEFAULT_TIMEZONE)}${caseSuffix(bookedCase, caseChoice.visitType)}. Please join on time.`,
      metadata: { appointmentId: appointment._id, doctorId, caseId: bookedCase?._id },
    });
  } catch (err) {
    console.log("CUSTOMER NOTIFICATION ERROR:", err);
  }
  // 🔔 Notify doctor
  try {
    await Notification.create({
      userId: doctorId,                    // doctor's ID
      userType: "doctor",                  // 👈 new field
      type: "appointment_confirmed",
      title: "New Appointment Booked",
      body: `${user.fullName || user.nickName || "A patient"} booked a ${caseChoice.visitType === "follow_up" ? "follow-up" : "slot"} on ${formatInZone(slotStart, doctorTimezone)}${caseSuffix(bookedCase, caseChoice.visitType)}.`,
      metadata: { appointmentId: appointment._id, patientId: userId, caseId: bookedCase?._id },
    });
  } catch (err) {
    console.log("DOCTOR NOTIFICATION ERROR:", err);
  }

  // 🎥 Auto meeting link → patient + doctor (in-app, email, WhatsApp).
  // Waits a few seconds at most; never fails the booking.
  const linkFields = await meetingLinkService.autoSendAfterBooking(appointment._id);
  if (linkFields) {
    for (const k of ["meetingLink", "meetingLinkSentAt", "meetingLinkSentBy", "meetingProvider", "meetingGeneratedAt"]) {
      appointment[k] = linkFields[k];
    }
  }

  return { appointment, paymentResult };
};

// ============================================
// 🅿️ PAYPAL — CREATE ORDER (booking)
// ============================================
/**
 * Validates the slot first (so we never send the buyer to PayPal for a slot
 * that's already dead), checks free-consult-card / cancel-credit eligibility
 * (read-only — never mutates; actual consumption only ever happens inside
 * createBooking, so there's exactly one place that can spend a credit), and
 * only creates a real PayPal order when the user genuinely owes money.
 */
const createAppointmentPaypalOrder = async ({
  userId,
  doctorId,
  scheduledAt,
  notes = "",
  platform = "zealtho",
  viewerTimezone = null,
  returnUrl,
  cancelUrl,
  reportIds = [],
  caseId = null,
  caseTitle = "",
}) => {
  const validated = await validateBookingSlot({ userId, doctorId, scheduledAt, viewerTimezone, platform });
  if (validated.error) return validated;
  const { user, doctor, slotStart } = validated;

  // 🗂️ New problem or follow-up in a case — checked before going to PayPal
  const caseChoice = await resolveBookingCase({ userId, user, caseId, caseTitle, notes });
  if (caseChoice.error) return caseChoice;

  // 💵 This patient's fee (USD) from the admin's country price list —
  // fixed into the PayPal order here, so it's exactly what gets charged.
  // The local amount they saw (e.g. ₹999) is kept on the ledger for the receipt.
  const priced = caseChoice.priced;
  const bookingFee = priced.fee;

  // 🎁 Free consult card or cancel credit available? Don't charge — tell the
  // frontend to use the existing free-booking endpoint instead, which is the
  // only place that actually consumes a card/credit (avoids double-spend).
  const nowForCard = new Date();
  const [hasCard, freshUser] = await Promise.all([
    FreeConsultCard.exists(
      platform === "yogat20"
        ? require("./yogaBookingWindow.service").cardForSlotQuery(userId, slotStart, nowForCard)
        : { user: userId, programId: platform, status: "available", validFrom: { $lte: nowForCard }, validUntil: { $gt: nowForCard } }
    ),
    User.findById(userId).select("freeAppointmentCredits"),
  ]);
  if (hasCard || freshUser?.freeAppointmentCredits > 0) {
    return { freeBooking: true };
  }

  const description = `${caseChoice.visitType === "follow_up" ? "Follow-up consultation" : "Consultation"} with ${doctor.fullName}`;

  let order;
  try {
    order = await paypal.createOrder({
      amount: bookingFee,
      currency: BOOKING_CURRENCY,
      description,
      referenceId: `appt_${userId}_${Date.now()}`,
      returnUrl,
      cancelUrl,
    });
  } catch (err) {
    console.error("[PAYPAL CREATE ORDER ERROR]:", err.message);
    return {
      error: {
        status: 502,
        code: "PAYPAL_UNREACHABLE",
        message: "We couldn't connect to PayPal. Please check your connection and try again — you haven't been charged.",
      },
    };
  }

  // 🧾 Ledger entry — the booking intent lives server-side from here on, so
  // finishing the payment never depends on the browser still having it.
  await PaymentTransaction.create({
    purpose: "appointment",
    orderId: order.orderId,
    customer: userId,
    buyerName: user.fullName || user.nickName || "A customer",
    platform,
    amount: bookingFee,
    currency: BOOKING_CURRENCY,
    description,
    context: {
      doctorId: String(doctorId),
      doctorName: doctor.fullName,
      scheduledAt: slotStart.toISOString(),
      notes: typeof notes === "string" ? notes.trim() : "",
      viewerTimezone,
      reportIds: (Array.isArray(reportIds) ? reportIds : []).map(String),
      display: { currency: priced.currency, localFee: priced.localFee, fxRate: priced.fxRate },
      // 🗂️ case chosen at checkout (null = new problem → new case)
      caseId: caseChoice.caseDoc ? String(caseChoice.caseDoc._id) : null,
      caseTitle: caseChoice.newCase?.title || "",
      visitType: caseChoice.visitType,
      followUpPriced: caseChoice.followUpPriced,
    },
  });

  return { orderId: order.orderId, approveUrl: order.approveUrl };
};

// ============================================
// 🅿️ PAYPAL — CAPTURE ORDER (booking)
// ============================================
// Why a paid booking couldn't be created — phrased for the patient's refund message
const friendlyBookingReason = (error) => {
  if (error.code === "USER_TIME_CONFLICT") return "You already have another appointment at this time";
  if (/past/i.test(error.message || "")) return "The appointment time has already passed";
  if (error.status === 409) return "This time slot was booked by someone else while you were paying";
  if (error.status === 404) return "This doctor is no longer available for bookings";
  if (error.status === 403) return "Your account is currently inactive";
  return "This appointment could no longer be booked";
};

/**
 * Creates the Appointment for a CAPTURED PayPal transaction, using the
 * booking intent stored on the transaction at create-order time.
 * Idempotent: if an appointment already exists for this capture (refresh,
 * double tab, background recovery), it's returned instead of duplicated.
 * If the slot is no longer bookable (taken while the buyer was on PayPal,
 * or already in the past), the payment is refunded and nothing is created.
 */
const finalizeAppointmentTx = async (tx) => {
  // ♻️ Already created for this capture? Just settle the ledger.
  const existing = await Appointment.findOne({ paymentProvider: "paypal", transactionId: tx.captureId });
  if (existing) {
    if (tx.status !== "completed") await markCompleted(tx, { appointmentId: existing._id, notify: false });
    // 🎥 a crash right after creating it may have skipped the link — a no-op
    // once sent (autoSendMeetingLink only claims unsent, unlocked ones)
    if (!existing.meetingLinkSentAt && !existing.meetingLink) {
      await meetingLinkService.autoSendAfterBooking(existing._id);
    }
    return { tx, record: existing };
  }

  const { doctorId, scheduledAt, notes = "", viewerTimezone = null } = tx.context || {};
  const userId = tx.customer;

  const validated = await validateBookingSlot({ userId, doctorId, scheduledAt, viewerTimezone, platform: tx.platform });
  if (validated.error) {
    return refundTransaction(tx, friendlyBookingReason(validated.error));
  }
  const { user, doctor, doctorTimezone, slotStart } = validated;

  // 💱 what the patient saw at checkout (older ledger rows: resolve now)
  const shown = tx.context?.display;
  const hasShown =
    shown && /^[A-Z]{3}$/.test(shown.currency || "") && Number(shown.fxRate) > 0 && Number(shown.localFee) >= 0;
  const { currency: displayCurrency, fxRateAtPurchase } = hasShown
    ? { currency: shown.currency, fxRateAtPurchase: Number(shown.fxRate) }
    : await resolveCustomerCurrency(user);
  const localFee = hasShown ? Number(shown.localFee) : null;

  // 🗂️ the case picked at checkout — already paid for at that price, so it's
  // only re-checked to still be this patient's (a closed one is reopened)
  const ctx = tx.context || {};
  let paidCase = null;
  if (ctx.caseId && mongoose.Types.ObjectId.isValid(ctx.caseId)) {
    paidCase = await PatientCase.findOne({ _id: ctx.caseId, user: userId }).lean();
    if (paidCase?.status === "closed") {
      await PatientCase.updateOne({ _id: paidCase._id }, { $set: { status: "open", closedAt: null } });
    }
  }
  const visitType = paidCase ? "follow_up" : "new";

  let appointment;
  try {
    appointment = await Appointment.create({
      user: userId,
      doctor: doctorId,
      patientName: user.fullName || user.nickName || "Patient",
      doctorName: doctor.fullName,
      platform: tx.platform,
      scheduledAt: slotStart,
      durationMinutes: SLOT_DURATION_MINUTES,
      fee: Number(tx.amount) || BOOKING_FEE, // exactly what PayPal charged
      currency: displayCurrency,
      fxRateAtPurchase,
      localFee,
      paymentStatus: "paid",
      paymentProvider: "paypal",
      transactionId: tx.captureId,
      status: "confirmed",
      notes,
      case: paidCase?._id || null,
      visitType,
      followUpPriced: !!paidCase && !!ctx.followUpPriced,
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      // Another request created it a split-second earlier — reuse it.
      const winner = await Appointment.findOne({ paymentProvider: "paypal", transactionId: tx.captureId });
      if (winner) {
        if (tx.status !== "completed") await markCompleted(tx, { appointmentId: winner._id, notify: false });
        return { tx, record: winner };
      }
    }
    throw err; // leaves tx "captured" — safe to retry / recovered by the background job
  }

  // 🗂️ new problem → its case (Case N)
  const bookedCase =
    paidCase ||
    (await createCaseForAppointment({
      appointmentId: appointment._id,
      userId,
      platform: tx.platform,
      newCase: { title: ctx.caseTitle || titleFromNotes(notes), description: notes },
    }));
  if (bookedCase) appointment.case = bookedCase._id;

  // 📄 attach reports uploaded at checkout (best-effort)
  await attachPendingReports({ userId, appointmentId: appointment._id, reportIds: tx.context?.reportIds });

  await markCompleted(tx, {
    appointmentId: appointment._id,
    detail: `Your consultation with ${doctor.fullName} is confirmed.`,
  });

  try {
    await Notification.create({
      userId,
      type: "appointment_confirmed",
      title: "Appointment Confirmed",
      body: `Your consultation with ${doctor.fullName} has been confirmed for ${formatInZone(slotStart, user.timezone || DEFAULT_TIMEZONE)}${caseSuffix(bookedCase, visitType)}. Please join on time.`,
      metadata: { appointmentId: appointment._id, doctorId, caseId: bookedCase?._id },
    });
  } catch (err) {
    console.log("CUSTOMER NOTIFICATION ERROR:", err);
  }
  try {
    await Notification.create({
      userId: doctorId,
      userType: "doctor",
      type: "appointment_confirmed",
      title: "New Appointment Booked",
      body: `${user.fullName || user.nickName || "A patient"} booked a ${visitType === "follow_up" ? "follow-up" : "slot"} on ${formatInZone(slotStart, doctorTimezone)}${caseSuffix(bookedCase, visitType)}.`,
      metadata: { appointmentId: appointment._id, patientId: userId, caseId: bookedCase?._id },
    });
  } catch (err) {
    console.log("DOCTOR NOTIFICATION ERROR:", err);
  }

  // 🎥 Auto meeting link → patient + doctor (never fails the booking)
  const linkFields = await meetingLinkService.autoSendAfterBooking(appointment._id);
  if (linkFields) {
    for (const k of ["meetingLink", "meetingLinkSentAt", "meetingLinkSentBy", "meetingProvider", "meetingGeneratedAt"]) {
      appointment[k] = linkFields[k];
    }
  }

  return { tx, record: appointment };
};

/**
 * Called when the buyer lands back on our site after approving on PayPal.
 * Only needs the orderId — everything else comes from the server-side
 * ledger entry. Safe to call repeatedly for the same order.
 */
const captureAppointmentPaypalOrder = async ({ orderId, userId }) => {
  const result = await completeCheckout({
    orderId,
    userId,
    purpose: "appointment",
    finalize: finalizeAppointmentTx,
  });
  if (result.error) return result;

  const tx = result.tx;
  const appointment = result.record || (await Appointment.findById(tx.appointment));
  return {
    appointment,
    paymentResult: {
      success: true,
      transactionId: tx.captureId,
      amount: tx.amount,
      currency: tx.currency,
      method: "paypal",
    },
  };
};

// ============================================
// 📋 LIST MY APPOINTMENTS
// ============================================
/**
 * @param {string} userId
 * @param {Object} options
 * @param {"upcoming"|"past"|"all"} [options.bucket="all"]
 * @param {number} [options.page=1]
 * @param {number} [options.limit=20]
 */
const listMyAppointments = async (
  userId,
  { bucket = "all", page = 1, limit = 20 } = {}
) => {
  const safePage = Math.max(parseInt(page, 10) || 1, 1);
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 50);

  const now = new Date();
  const query = { user: userId };

  // 🕒 An appointment stays "upcoming" until its slot ENDS, not until it
  // starts, so a customer joining a few minutes late can still see the link.
  const slotEnd = {
    $add: [
      "$scheduledAt",
      { $multiply: [{ $ifNull: ["$durationMinutes", SLOT_DURATION_MINUTES] }, 60 * 1000] },
    ],
  };

  if (bucket === "upcoming") {
    query.$expr = { $gt: [slotEnd, now] };
    query.status = { $in: ["pending", "confirmed"] };
  } else if (bucket === "past") {
    // Past = either the slot has ended OR status is final (completed/cancelled/no_show)
    query.$or = [
      { $expr: { $lte: [slotEnd, now] } },
      { status: { $in: ["completed", "cancelled", "no_show"] } },
    ];
  }

  // Sort: upcoming → soonest first; past → most recent first
  const sort = bucket === "upcoming" ? { scheduledAt: 1 } : { scheduledAt: -1 };

  const [total, appointments] = await Promise.all([
    Appointment.countDocuments(query),
    Appointment.find(query)
      .populate("doctor", "fullName domain photo updatedAt")
      .sort(sort)
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
  ]);

  // 📄 my uploaded reports per appointment
  const reportMap = await reportsByAppointment(appointments.map((a) => a._id));
  for (const a of appointments) a.reports = reportMap[String(a._id)] || [];

  // 🗂️ case badge ("Case 2 · Fever · Follow-up")
  const caseMap = await caseInfoFor(appointments);
  for (const a of appointments) a.caseInfo = caseMap[String(a._id)] || null;

  return {
    appointments,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit),
      hasMore: safePage * safeLimit < total,
    },
  };
};

// ============================================
// 👁️ GET SINGLE APPOINTMENT (must belong to user)
// ============================================
const getMyAppointmentById = async (userId, appointmentId) => {
  const appointment = await Appointment.findOne({ _id: appointmentId, user: userId })
    .populate("doctor", "fullName domain photo updatedAt")
    .lean();
  if (appointment) {
    const reportMap = await reportsByAppointment([appointment._id]);
    appointment.reports = reportMap[String(appointment._id)] || [];
    const caseMap = await caseInfoFor([appointment]);
    appointment.caseInfo = caseMap[String(appointment._id)] || null;
  }
  return appointment;
};

// ============================================
// ❌ CANCEL BY USER (no refund, no credit) — reason optional
// ============================================
const cancelByUser = async (userId, appointmentId, reason = "") => {
  const appointment = await Appointment.findOne({
    _id: appointmentId,
    user: userId,
  });

  if (!appointment) return { error: { status: 404, message: "Appointment not found" } };

  if (["cancelled", "completed", "no_show"].includes(appointment.status)) {
    return { error: { status: 400, message: `Cannot cancel a ${appointment.status} appointment` } };
  }

  // ⏱️ Once the appointment has started the customer can't cancel it — they
  // attend, or the doctor marks it No Show. Doctors have no such limit.
  if (Date.now() >= new Date(appointment.scheduledAt).getTime()) {
    return {
      error: {
        status: 400,
        message: "This appointment has already started and can no longer be cancelled.",
      },
    };
  }

  const cleanReason = (reason || "").trim();

  appointment.status = "cancelled";
  appointment.cancelledBy = "user";
  appointment.cancelledReason = cleanReason || "Cancelled by user";
  // 🔒 the link dies with the appointment (booking another doctor = new link)
  appointment.meetingLink = "";
  appointment.meetingLinkSentAt = null;
  appointment.meetingLinkSentBy = null;
  await appointment.save();
  meetingLinkService.closeMeetingRoom(appointment._id);

  // 🎁 sync linked free-consult card → cancelled (credit NOT refunded, by design)
  if (appointment.paidWithPlanCredit) {
    try {
      await FreeConsultCard.updateOne(
        { appointment: appointment._id },
        { $set: { status: "cancelled" } }
      );
    } catch (err) {
      console.log("CARD CANCEL SYNC ERROR:", err.message);
    }
  }
  // 🔔 Notify doctor (rendered in the doctor's own zone)
  try {
    const doctorForZone = await Doctor.findById(appointment.doctor).select("timezone").lean();
    await Notification.create({
      userId: appointment.doctor,
      userType: "doctor",
      type: "appointment_cancelled",
      title: "Appointment Cancelled",
      body: `${appointment.patientName} cancelled their appointment scheduled for ${formatInZone(appointment.scheduledAt, doctorForZone?.timezone || DEFAULT_TIMEZONE)}.${cleanReason ? ` Reason: ${cleanReason}` : ""}`,
      metadata: { appointmentId: appointment._id, reason: cleanReason },
    });
  } catch (err) { }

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
// 🔁 RESCHEDULE BY USER (max once, money untouched)
// ============================================
const rescheduleByUser = async (userId, appointmentId, scheduledAt, reason) => {
  const cleanReason = (reason || "").trim();
  if (!cleanReason) {
    return { error: { status: 400, message: "Reschedule reason is required" } };
  }

  const appointment = await Appointment.findOne({
    _id: appointmentId,
    user: userId,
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

  // ⏱️ Customers can only reschedule for free 48+ hours before the slot —
  // inside that window the appointment must be attended or cancelled
  // (existing no-refund cancellation rule), not moved.
  if (isWithinRescheduleCutoff(appointment.scheduledAt)) {
    return {
      error: {
        status: 400,
        message: "This appointment is within 48 hours and can no longer be rescheduled. You can still cancel if needed.",
        code: "RESCHEDULE_CUTOFF",
      },
    };
  }

  // 🌍 Fetch the doctor's zone once — their wall-clock grid governs slot
  // alignment, day-of-week matching, and how times read in notifications.
  const doctorForReschedule = await Doctor.findById(appointment.doctor)
    .select("fullName personalEmail timezone")
    .lean();
  const doctorTimezone = doctorForReschedule?.timezone || DEFAULT_TIMEZONE;

  // Validate new slot timing
  const slotStart = new Date(scheduledAt);
  if (isNaN(slotStart.getTime())) {
    return { error: { status: 400, message: "Invalid scheduledAt" } };
  }

  // 🧘 Yoga T20: the new time must also be inside the plan's booking window
  if (appointment.platform === "yogat20") {
    const { checkYogaSlot } = require("./yogaBookingWindow.service");
    const blocked = await checkYogaSlot(userId, slotStart, new Date(slotStart.getTime() + SLOT_DURATION_MINUTES * 60 * 1000));
    if (blocked) return { error: blocked };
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

  // 🛡️ Block if the user already has ANOTHER appointment at this new time
  const userBusy = await userHasConflictingAppointment({
    userId,
    slotStart,
    slotEnd,
    excludeAppointmentId: appointment._id,
  });
  if (userBusy) {
    return {
      error: {
        status: 409,
        message: "You already have an appointment at this time. Please check your appointments.",
        code: "USER_TIME_CONFLICT",
      },
    };
  }

  const oldTime = appointment.scheduledAt;

  // 🔄 Apply reschedule (money untouched)
  appointment.scheduledAt = slotStart;
  appointment.rescheduleCount = (appointment.rescheduleCount || 0) + 1;
  appointment.rescheduleReason = cleanReason;
  appointment.rescheduledBy = "user";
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

  // 🔔 In-app notify doctor (rendered in the doctor's own zone)
  try {
    await Notification.create({
      userId: appointment.doctor,
      userType: "doctor",
      type: "appointment_rescheduled",
      title: "Appointment Rescheduled",
      body: `${appointment.patientName} rescheduled their appointment from ${formatInZone(oldTime, doctorTimezone)} to ${formatInZone(slotStart, doctorTimezone)}. Reason: ${cleanReason}`,
      metadata: { appointmentId: appointment._id, reason: cleanReason },
    });
  } catch (err) { }

  // 🔔 In-app notify the user too — confirms their own reschedule went
  // through, rendered in their own zone (not the doctor's).
  const userForReschedule = await User.findById(userId)
    .select("fullName nickName email timezone")
    .lean();
  const userTimezone = userForReschedule?.timezone || DEFAULT_TIMEZONE;

  try {
    await Notification.create({
      userId,
      type: "appointment_rescheduled",
      title: "Appointment Rescheduled",
      body: `Your consultation with ${doctorForReschedule?.fullName || "your doctor"} has been moved to ${formatInZone(slotStart, userTimezone)}.`,
      // the meeting-link WhatsApp above already told them the new time
      metadata: { appointmentId: appointment._id, doctorId: appointment.doctor, whatsappAlreadySent: !!linkForEmail },
    });
  } catch (err) { }

  // 📧 Email doctor + user
  try {
    const emailService = require("./email.service");
    const doctorDoc = doctorForReschedule;
    // 📧 doctors have no login email field — their mail goes to personalEmail
    if (doctorDoc?.personalEmail) {
      await emailService.sendRescheduleNotification({
        to: doctorDoc.personalEmail,
        recipientName: doctorDoc.fullName || "Doctor",
        otherPartyName: appointment.patientName || "your patient",
        oldTime,
        newTime: slotStart,
        reason: cleanReason,
        rescheduledByLabel: "patient",
        isDoctor: true,
        timezone: doctorTimezone,
        meetingLink: linkForEmail,
        durationMinutes: appointment.durationMinutes,
      });
    }
    if (userForReschedule?.email) {
      await emailService.sendRescheduleNotification({
        to: userForReschedule.email,
        recipientName: userForReschedule.fullName || userForReschedule.nickName || "there",
        otherPartyName: doctorDoc?.fullName || "your doctor",
        oldTime,
        newTime: slotStart,
        reason: cleanReason,
        rescheduledByLabel: "you",
        isDoctor: false,
        timezone: userTimezone,
        meetingLink: linkForEmail,
        durationMinutes: appointment.durationMinutes,
      });
    }
  } catch (err) {
    console.log("RESCHEDULE EMAIL ERROR:", err);
  }

  const populated = await Appointment.findById(appointment._id)
    .populate("doctor", "fullName domain photo updatedAt")
    .lean();

  return { appointment: populated };
};

// ============================================
// ✅ MARK CONSULTATION COMPLETE (creates Consultation → revenue counted)
// ============================================
const markComplete = async ({ appointmentId, actorId, actorType }) => {
  // actorType: "user" | "doctor"
  const query = { _id: appointmentId };
  if (actorType === "user") query.user = actorId;
  if (actorType === "doctor") query.doctor = actorId;

  const appointment = await Appointment.findOne(query);
  if (!appointment) return { error: { status: 404, message: "Appointment not found" } };

  if (appointment.status === "completed") {
    return { error: { status: 400, message: "Already marked complete" } };
  }
  if (["cancelled", "no_show"].includes(appointment.status)) {
    return { error: { status: 400, message: `Cannot complete a ${appointment.status} appointment` } };
  }

  // // ⏰ Only allow completion after scheduled start time
  // if (new Date(appointment.scheduledAt) > new Date()) {
  //   return { error: { status: 400, message: "Cannot mark complete before scheduled time" } };
  // }

  // 🔗 Only allow completion after meeting link has been sent
  if (!appointment.meetingLinkSentAt) {
    return { error: { status: 400, message: "Meeting hasn't started yet" } };
  }
  // ⏰ the link now goes out at booking — completion opens 5 min after the start
  if (!meetingLinkService.hasJoinWindowOpened(appointment)) {
    return { error: { status: 400, message: "You can mark it complete 5 minutes after the meeting starts." } };
  }

  appointment.status = "completed";
  appointment.completedBy = actorType;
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
      console.log("CARD COMPLETE SYNC ERROR:", err.message);
    }
  }

  // 🔔 "you can book a follow-up for Case N" (best-effort)
  await notifyFollowUpAvailable(appointment._id);

  // 💰 Create Consultation record → revenue counted now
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

  return { appointment };
};

// ============================================
// ✏️ UPDATE NOTES (patient edits their problem — only before consult)
// ============================================
const updateMyNotes = async (userId, appointmentId, notes) => {
  const appointment = await Appointment.findOne({
    _id: appointmentId,
    user: userId,
  });

  if (!appointment) {
    return { error: { status: 404, message: "Appointment not found" } };
  }

  // 🛡️ Only editable while still upcoming
  if (!["pending", "confirmed"].includes(appointment.status)) {
    return {
      error: {
        status: 400,
        message: `Cannot edit problem for a ${appointment.status} appointment`,
      },
    };
  }

  appointment.notes = notes;
  await appointment.save();

  const populated = await Appointment.findById(appointment._id)
    .populate("doctor", "fullName domain photo updatedAt")
    .lean();

  return { appointment: populated };
};

module.exports = {
  createBooking,
  createAppointmentPaypalOrder,
  captureAppointmentPaypalOrder,
  finalizeAppointmentTx,
  listMyAppointments,
  getMyAppointmentById,
  cancelByUser,
  rescheduleByUser,
  markComplete,
  updateMyNotes,
  BOOKING_FEE,
  BOOKING_CURRENCY,
};