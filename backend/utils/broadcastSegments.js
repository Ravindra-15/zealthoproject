/**
 * Broadcast recipient groups for one program (client, 29 Dec).
 * The admin picks who gets a message:
 *   all                  — everyone who ever had a plan or trial of this program
 *   plan_active          — has a paid plan running right now
 *   trial_active         — on a free trial right now (no paid plan)
 *   trial_not_purchased  — took a free trial, it ended, and never bought a plan
 *   plan_expired         — bought a plan before, none running now and no renewal queued
 * A person is placed from their subscriptions at send time, so the groups are
 * always current. Plans earned through referrals count as paid plans.
 */

const SEGMENTS = {
  all: { label: "All users", hint: "Everyone who ever had a plan or free trial" },
  plan_active: { label: "Plan purchased", hint: "Members with a paid plan running now" },
  trial_active: { label: "On free trial", hint: "Users on a free trial right now" },
  trial_not_purchased: { label: "Trial ended, no plan", hint: "Took a free trial but never bought a plan" },
  plan_expired: { label: "Plan expired", hint: "Bought a plan before; it ended and wasn't renewed" },
};
const SEGMENT_KEYS = Object.keys(SEGMENTS);

const isPaid = (s) => !s.isTrial && s.paymentStatus === "paid";
const runningAt = (s, now) => s.status === "active" && new Date(s.startDate) <= now && now < new Date(s.endDate);

/** pure: which groups one customer is in, from their subscriptions to this program */
const segmentsFor = (subs = [], now = new Date()) => {
  const list = Array.isArray(subs) ? subs : [];
  if (!list.length) return [];
  const activePaid = list.some((s) => isPaid(s) && runningAt(s, now));
  const upcomingPaid = list.some((s) => isPaid(s) && s.status === "active" && new Date(s.startDate) > now);
  const everPaid = list.some(isPaid);
  const everTrial = list.some((s) => s.isTrial);
  const activeTrial = list.some((s) => s.isTrial && runningAt(s, now));

  const out = ["all"];
  if (activePaid) out.push("plan_active");
  if (activeTrial && !activePaid) out.push("trial_active");
  if (everTrial && !everPaid && !activeTrial) out.push("trial_not_purchased");
  if (everPaid && !activePaid && !upcomingPaid) out.push("plan_expired");
  return out;
};

/** customer ids in a group for a program (reads subscriptions once) */
const customerIdsForSegment = async (ProgramSubscription, programId, segment = "all", now = new Date()) => {
  const rows = await ProgramSubscription.aggregate([
    { $match: { programId, customer: { $ne: null } } },
    {
      $group: {
        _id: "$customer",
        subs: { $push: { isTrial: "$isTrial", status: "$status", paymentStatus: "$paymentStatus", startDate: "$startDate", endDate: "$endDate" } },
      },
    },
  ]);
  return rows.filter((r) => segmentsFor(r.subs, now).includes(segment)).map((r) => r._id);
};

module.exports = { SEGMENTS, SEGMENT_KEYS, segmentsFor, customerIdsForSegment };
