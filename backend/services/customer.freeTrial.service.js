/**
 * ============================================
 * CUSTOMER MODULE — Free Trial Service (YogaT20)
 * ============================================
 * A "trial" is two records working together:
 *  - FreeTrialRequest: the ask + admin's decision
 *  - ProgramSubscription (isTrial:true): the actual access grant, created
 *    only once the request is approved
 *
 * Rules (client, 17 Dec — settings are the super admin's, see
 * trialSettings.service):
 *  - trials can be switched off; running trials are never cut short
 *  - trial length = settings.durationDays
 *  - no trial while the user has an active (or already-paid, queued) plan
 *  - after a trial, the next one is allowed `cooldownMonths` after the
 *    START of the last trial (default 6 months)
 *  - buying a plan during a trial ends the trial at once and the plan
 *    starts immediately (endTrialForPurchase)
 *  - a rejected request never blocks a new one
 * ============================================
 */

const FreeTrialRequest = require("../models/FreeTrialRequest");
const ProgramSubscription = require("../models/ProgramSubscription");
const { notifyAllAdmins } = require("./admin.notification.service");
const { getTrialSettings, addMonths } = require("./trialSettings.service");

const TRIAL_PROGRAM_ID = "yogat20";
const TRIAL_PROGRAM_NAME = "Yoga T20";
// legacy default only — the live value is settings.durationDays
const TRIAL_DURATION_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

// a paid plan that is running now OR already bought and starting later
const findActivePaidPlan = (userId) =>
  ProgramSubscription.findOne({
    customer: userId,
    programId: TRIAL_PROGRAM_ID,
    isTrial: { $ne: true },
    status: "active",
    endDate: { $gt: new Date() },
  }).lean();

const findRunningTrial = (userId) =>
  ProgramSubscription.findOne({
    customer: userId,
    programId: TRIAL_PROGRAM_ID,
    isTrial: true,
    status: "active",
    endDate: { $gt: new Date() },
  })
    .sort({ startDate: -1 })
    .lean();

const findLastTrial = (userId) =>
  ProgramSubscription.findOne({ customer: userId, programId: TRIAL_PROGRAM_ID, isTrial: true })
    .sort({ startDate: -1 })
    .lean();

// When can this user take a trial again? (null = never taken one)
const nextTrialDateFor = (lastTrial, settings) =>
  lastTrial ? addMonths(lastTrial.startDate, settings.cooldownMonths) : null;

// ============================================
// 🔍 CURRENT TRIAL STATE FOR THIS USER
// ============================================
// states: active_trial | pending | has_active_plan | trial_expired (cooling
// down, with nextEligibleAt) | disabled | rejected | none
// `skipPending` is used when the admin approves (the request itself is pending).
const computeTrialState = async (userId, { skipPending = false } = {}) => {
  const settings = await getTrialSettings(TRIAL_PROGRAM_ID);
  const base = { durationDays: settings.durationDays, cooldownMonths: settings.cooldownMonths, trialsEnabled: settings.enabled };

  const running = await findRunningTrial(userId);
  if (running) {
    const msLeft = new Date(running.endDate).getTime() - Date.now();
    return {
      ...base,
      state: "active_trial",
      daysRemaining: Math.max(0, Math.ceil(msLeft / DAY_MS)),
      startDate: running.startDate,
      endDate: running.endDate,
      trialDays: Math.max(1, Math.round((new Date(running.endDate) - new Date(running.startDate)) / DAY_MS)),
    };
  }

  const latestRequest = await FreeTrialRequest.findOne({ user: userId, programId: TRIAL_PROGRAM_ID })
    .sort({ createdAt: -1 })
    .lean();

  if (!skipPending && latestRequest?.status === "pending") {
    return { ...base, state: "pending", requestId: latestRequest._id };
  }

  if (await findActivePaidPlan(userId)) {
    return { ...base, state: "has_active_plan" };
  }

  const lastTrial = await findLastTrial(userId);
  const nextEligibleAt = nextTrialDateFor(lastTrial, settings);
  if (nextEligibleAt && nextEligibleAt > new Date()) {
    return {
      ...base,
      state: "trial_expired",
      lastTrialEndedAt: lastTrial.endDate,
      nextEligibleAt,
    };
  }

  if (!settings.enabled) return { ...base, state: "disabled" };

  if (!skipPending && latestRequest?.status === "rejected") {
    return { ...base, state: "rejected", requestId: latestRequest._id, rejectionReason: latestRequest.rejectionReason || "" };
  }

  return { ...base, state: "none", hadTrialBefore: !!lastTrial };
};

const getTrialStatus = (userId) => computeTrialState(userId);

// message for a state that can't take a trial, else null
const blockedMessage = (s) => {
  switch (s.state) {
    case "active_trial":
      return "You're already on an active free trial.";
    case "pending":
      return "Your free trial request is already pending approval.";
    case "has_active_plan":
      return "You already have an active YogaT20 plan, so a free trial isn't needed.";
    case "trial_expired":
      return `You can take your next free trial from ${new Date(s.nextEligibleAt).toDateString()}.`;
    case "disabled":
      return "Free trials aren't available right now.";
    default:
      return null;
  }
};

// ============================================
// ✍️ REQUEST A TRIAL
// ============================================
const requestTrial = async (userId, user) => {
  const status = await computeTrialState(userId);
  const blocked = blockedMessage(status);
  if (blocked) return { error: { status: 400, message: blocked } };
  // state is "none" or "rejected" — both allowed to request

  // 🔒 one pending request at a time, even if two clicks race each other
  const request = await FreeTrialRequest.findOneAndUpdate(
    { user: userId, programId: TRIAL_PROGRAM_ID, status: "pending" },
    { $setOnInsert: { user: userId, programId: TRIAL_PROGRAM_ID, status: "pending" } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );

  try {
    await notifyAllAdmins({
      type: "free_trial_request",
      title: "New Free Trial Request",
      body: `${user?.fullName || user?.nickName || "A customer"} requested a free YogaT20 trial.`,
      metadata: { requestId: request._id, userId, link: "/admin/trial-approvals" },
    });
  } catch (err) {
    console.log("FREE TRIAL ADMIN NOTIFY ERROR:", err.message);
  }

  return { request };
};

// ============================================
// 🛒 PLAN BOUGHT DURING A TRIAL → end the trial now
// ============================================
// Called only after payment succeeded. The plan then starts immediately
// (callers use `new Date()` as its start). Returns the ended trial or null.
const endTrialForPurchase = async (customerId, programId) => {
  if (!customerId || programId !== TRIAL_PROGRAM_ID) return null;
  const now = new Date();
  return ProgramSubscription.findOneAndUpdate(
    { customer: customerId, programId, isTrial: true, status: "active", endDate: { $gt: now } },
    { $set: { status: "expired", endDate: now, trialEndedByPurchaseAt: now } },
    { returnDocument: "after" }
  ).lean();
};

module.exports = {
  TRIAL_PROGRAM_ID,
  TRIAL_PROGRAM_NAME,
  TRIAL_DURATION_DAYS,
  getTrialStatus,
  computeTrialState,
  blockedMessage,
  requestTrial,
  endTrialForPurchase,
  nextTrialDateFor,
  findLastTrial,
  findActivePaidPlan,
};
