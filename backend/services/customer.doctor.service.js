/**
 * CUSTOMER MODULE — Public Doctor Service
 * Returns active, profile-complete doctors only.
 * Sensitive fields (password, loginAttempts, etc.) excluded — public exposure safe.
 */

const Doctor = require("../models/Doctor");
const { DOCTOR_PROGRAMS } = require("../utils/doctorConstants");

// 🏥 doctors shown in a program: those the admin picked it for, plus doctors
// onboarded before programs existed (no list → every program). An unknown or
// missing program (older app builds) shows every doctor, as before.
const programMatch = (program) =>
  DOCTOR_PROGRAMS.includes(program)
    ? { $or: [{ programs: { $exists: false } }, { programs: null }, { programs: { $size: 0 } }, { programs: program }] }
    : {};
const isInProgram = (doctor, program) =>
  !DOCTOR_PROGRAMS.includes(program) || !Array.isArray(doctor?.programs) || doctor.programs.length === 0 || doctor.programs.includes(program);
const { buildZonedSlotDate, DEFAULT_TIMEZONE } = require("../utils/timezone");

// ============================================
// 🔒 PUBLIC FIELD WHITELIST
// ============================================
// Only these fields are ever returned to unauthenticated visitors
const PUBLIC_FIELDS = [
  "_id",
  "fullName",
  "domain",
  "specializations",
  "shortBio",
  "photo",
  "qualifications",
  "yearsOfExperience",
  "updatedAt",
  "isFeatured",
  "featuredUntil",
  "timezone",
].join(" ");

// ============================================
// 📋 LIST PUBLIC DOCTORS
// ============================================
const listPublicDoctors = async ({
  page = 1,
  limit = 10,
  search = "",
  specialty = "",
  program = "",
} = {}) => {
  const safePage = Math.max(parseInt(page, 10) || 1, 1);
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 50);
  const safeSearch = typeof search === "string" ? search.trim() : "";
  const safeSpecialty = typeof specialty === "string" ? specialty.trim() : "";

  // 🔒 Always enforce these — public visitors must NOT see inactive/incomplete doctors
  const query = {
    isActive: true,
    isProfileComplete: true,
  };

  // 🔍 Search across name, domain, specializations
  if (safeSearch) {
    const escaped = safeSearch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "i");
    query.$or = [
      { fullName: regex },
      { domain: regex },
      { specializations: regex }, // matches any element in array
    ];
  }

  // 🏷️ Specialty filter (case-insensitive exact within array)
  if (safeSpecialty) {
    const escaped = safeSpecialty.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    query.specializations = { $regex: new RegExp(`^${escaped}$`, "i") };
  }

  // 🌟 FETCH FEATURED DOCTORS FIRST (ignores search/filter — always on top)
  const now = new Date();
  const featuredDoctors = await Doctor.find({
    isActive: true,
    isProfileComplete: true,
    isFeatured: true,
    $and: [
      {
        $or: [
          { featuredUntil: null }, // permanent
          { featuredUntil: { $gt: now } }, // still within featured window
        ],
      },
      programMatch(program),
    ],
  })
    .select(PUBLIC_FIELDS)
    .sort({ createdAt: -1 })
    .lean();

  const featuredIds = featuredDoctors.map((d) => d._id);

  // 🔒 Exclude featured doctors from normal results (avoid duplicates)
  query._id = { $nin: featuredIds };
  // 🏥 only doctors shown in this program
  query.$and = [programMatch(program)];

  const [total, doctors] = await Promise.all([
    Doctor.countDocuments(query),
    Doctor.find(query)
      .select(PUBLIC_FIELDS)
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
  ]);

  // 🌟 Prepend featured doctors ONLY on page 1
  const finalDoctors =
    safePage === 1 ? [...featuredDoctors, ...doctors] : doctors;

  return {
    doctors: finalDoctors,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total: total + featuredDoctors.length,
      totalPages: Math.ceil((total + featuredDoctors.length) / safeLimit),
      hasMore: safePage * safeLimit < total,
    },
  };
};

// ============================================
// 👁️ GET PUBLIC DOCTOR DETAILS
// ============================================
// Returns single doctor (for future detail page); same field whitelist
const getPublicDoctorById = async (doctorId, program = "") => {
  const doctor = await Doctor.findOne({
    _id: doctorId,
    isActive: true,
    isProfileComplete: true,
    ...programMatch(program),
  })
    .select(PUBLIC_FIELDS)
    .lean();

  return doctor || null;
};

// ============================================
// 📅 GET SINGLE-DAY AVAILABILITY (for customer booking)
// ============================================
/**
 * Returns slot statuses for a doctor on a single date.
 * Customer-facing — no PII (no patient names, no time-off reasons).
 *
 * @param {string} doctorId
 * @param {string} dateStr - "YYYY-MM-DD"
 * @returns {Promise<{ date, dayOfWeek, slots: [{ time, isBookable }] }> | null}
 */
const getDayAvailability = async (doctorId, dateStr, program = "") => {
  const Doctor = require("../models/Doctor");
  const AvailabilityTemplate = require("../models/AvailabilityTemplate");
  const TimeOff = require("../models/TimeOff");
  const Appointment = require("../models/Appointment");
  const {
    generateSlotStartTimes,
    SLOT_DURATION_MINUTES,
  } = require("../utils/availabilityConstants");

  // 🔒 Verify doctor exists, is active, and profile complete
  const doctor = await Doctor.findOne({
    _id: doctorId,
    isActive: true,
    isProfileComplete: true,
    ...programMatch(program),
  })
    .select("_id timezone")
    .lean();
  if (!doctor) return null;

  const doctorTimezone = doctor.timezone || DEFAULT_TIMEZONE;

  // 🗓️ Build day bounds (UTC) — start = 00:00, end = next day 00:00
  const dayStart = new Date(`${dateStr}T00:00:00.000Z`);
  if (isNaN(dayStart.getTime())) return null;
  const dayEnd = new Date(dayStart);
  dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);

  const dayOfWeek = dayStart.getUTCDay(); // 0–6

  // 🚫 Block past dates entirely (today is OK, yesterday is not)
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  if (dayStart < today) {
    return {
      date: dateStr,
      dayOfWeek,
      doctorTimezone,
      slots: generateSlotStartTimes().map((time) => ({
        time,
        isBookable: false,
      })),
    };
  }

  // 📥 Parallel fetch: template, time-offs in this day, existing bookings
  const [template, timeOffs, appointments] = await Promise.all([
    AvailabilityTemplate.findOne({ doctor: doctorId }).lean(),
    TimeOff.find({
      doctor: doctorId,
      startsAt: { $lt: dayEnd },
      endsAt: { $gt: dayStart },
    }).lean(),
    Appointment.find({
      doctor: doctorId,
      scheduledAt: { $gte: dayStart, $lt: dayEnd },
      status: { $in: ["pending", "confirmed", "completed"] },
    }).lean(),
  ]);

  // 🔧 Today-only: also block past time slots
  // const isToday = dayStart.getTime() === today.getTime();
  // const isToday =
  // dateStr === new Date().toISOString().split("T")[0];
  // const now = new Date();
  // 🔧 Today-only: also block past time slots
  // const now = new Date();

  // const currentDateStr = now.toISOString().split("T")[0];

  // const isToday = dateStr === currentDateStr;
  const nowUtc = new Date();

  const todayUtcDate = nowUtc.toISOString().split("T")[0];

  const isToday = dateStr === todayUtcDate;
  // 🪪 Lookup: which slots is the doctor open for on this dayOfWeek?
  const openSet = new Set(
    (template?.weekly?.find((d) => d.dayOfWeek === dayOfWeek) || { slots: [] })
      .slots
  );

  const slotTimes = generateSlotStartTimes();

  const slots = slotTimes.map((hhmm) => {
    // 🌍 "hhmm" is the doctor's own local wall-clock time (e.g. "09:00" =
    // 9 AM where the doctor practices) — convert through THEIR zone to get
    // the real instant, not a raw UTC guess.
    const slotStart = buildZonedSlotDate(dateStr, hhmm, doctorTimezone);
    const slotEnd = new Date(slotStart.getTime() + SLOT_DURATION_MINUTES * 60000);

    // ❌ Past slot today — cut off at the slot's START, not its end. This
    // must match createBooking's own "cannot book in the past" check
    // (also start-based), otherwise a slot can show as bookable here for
    // its whole duration while actually failing the moment it's booked.
    if (isToday && slotStart <= nowUtc)
      return { time: hhmm, isBookable: false };
    // ❌ Doctor not open on this dayOfWeek
    if (!openSet.has(hhmm)) return { time: hhmm, isBookable: false };

    // ❌ Time-off overlap
    const blocked = timeOffs.some(
      (t) => new Date(t.startsAt) < slotEnd && new Date(t.endsAt) > slotStart
    );
    if (blocked) return { time: hhmm, isBookable: false };

    // ❌ Already booked
    const taken = appointments.some((a) => {
      const aStart = new Date(a.scheduledAt);
      const aEnd = new Date(
        aStart.getTime() + (a.durationMinutes || SLOT_DURATION_MINUTES) * 60000
      );
      return aStart < slotEnd && aEnd > slotStart;
    });
    if (taken) return { time: hhmm, isBookable: false };

    return { time: hhmm, isBookable: true };
  });

  return {
    date: dateStr,
    dayOfWeek,
    doctorTimezone,
    slots,
  };
};

module.exports = {
  programMatch,
  isInProgram,
  listPublicDoctors,
  getPublicDoctorById,
  getDayAvailability,
};