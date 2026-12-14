/**
 * ADMIN MODULE — Doctor Input Validators
 * Validates and sanitizes request data before reaching controllers.
 *
 * Each validator runs BEFORE the controller and returns 400 on failure.
 */

const { DOCTOR_LIMITS, DOCTOR_PROGRAMS } = require("../utils/doctorConstants");

// 🏥 "programs" may arrive as an array, a JSON string (multipart form) or
// "a,b". Returns the clean list, or null when it's invalid / empty.
const parsePrograms = (raw) => {
  let list = raw;
  if (typeof raw === "string") {
    try {
      list = JSON.parse(raw);
    } catch {
      list = raw.split(",");
    }
  }
  if (!Array.isArray(list)) return null;
  const clean = [...new Set(list.map((p) => String(p || "").trim().toLowerCase()).filter(Boolean))];
  if (!clean.length || clean.some((p) => !DOCTOR_PROGRAMS.includes(p))) return null;
  return DOCTOR_PROGRAMS.filter((p) => clean.includes(p)); // fixed order
};
const mongoose = require("mongoose");
const fs = require("fs");
const { isValidTimezone } = require("../utils/timezone");

// 🧹 Reject + delete files multer already saved for this request
const rejectCreate = (req, res, message) => {
  for (const field of ["photo", "licenceDocument"]) {
    const file = req.files?.[field]?.[0];
    if (file?.path) {
      try { if (fs.existsSync(file.path)) fs.unlinkSync(file.path); } catch { /* ignore */ }
    }
  }
  return res.status(400).json({ success: false, message });
};

// ============================================
// 🔧 HELPERS
// ============================================

// 🧮 Count visible characters in HTML (excludes tags + entities)
const countVisibleChars = (html) => {
  if (typeof html !== "string") return 0;
  const textOnly = html
    .replace(/<[^>]*>/g, "")           // Strip HTML tags
    .replace(/&nbsp;/g, " ")           // Replace nbsp
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  return textOnly.trim().length;
};

const isValidObjectId = (id) =>
  typeof id === "string" && mongoose.Types.ObjectId.isValid(id);

const isNonEmptyString = (val) =>
  typeof val === "string" && val.trim().length > 0;

// ============================================
// 🆕 VALIDATE CREATE DOCTOR
// ============================================

const validateCreateDoctor = (req, res, next) => {
  const { fullName, domain, specializations, shortBio } = req.body;

  // ============================================
  // 📝 fullName
  // ============================================
  if (!isNonEmptyString(fullName)) {
    return res.status(400).json({
      success: false,
      message: "Full name is required",
    });
  }

  const trimmedName = fullName.trim();
  if (trimmedName.length < DOCTOR_LIMITS.FULL_NAME_MIN) {
    return res.status(400).json({
      success: false,
      message: `Full name must be at least ${DOCTOR_LIMITS.FULL_NAME_MIN} characters`,
    });
  }

  if (trimmedName.length > DOCTOR_LIMITS.FULL_NAME_MAX) {
    return res.status(400).json({
      success: false,
      message: `Full name cannot exceed ${DOCTOR_LIMITS.FULL_NAME_MAX} characters`,
    });
  }

  // 🔒 Allow letters, spaces, dots, hyphens, apostrophes (international names)
  if (!/^[a-zA-Z\u00C0-\u017F\s.''-]+$/.test(trimmedName)) {
    return res.status(400).json({
      success: false,
      message: "Full name contains invalid characters",
    });
  }

  // ============================================
  // 📝 domain
  // ============================================
  if (!isNonEmptyString(domain)) {
    return res.status(400).json({
      success: false,
      message: "Domain is required",
    });
  }

  if (domain.trim().length > DOCTOR_LIMITS.DOMAIN_MAX) {
    return res.status(400).json({
      success: false,
      message: `Domain cannot exceed ${DOCTOR_LIMITS.DOMAIN_MAX} characters`,
    });
  }

  // ============================================
  // 📝 specializations
  // ============================================
  let parsedSpecs = specializations;

  // Handle multipart/form-data — specializations may arrive as JSON string
  if (typeof specializations === "string") {
    try {
      parsedSpecs = JSON.parse(specializations);
    } catch {
      // If not JSON, treat as comma-separated
      parsedSpecs = specializations.split(",").map((s) => s.trim()).filter(Boolean);
    }
  }

  if (!Array.isArray(parsedSpecs) || parsedSpecs.length === 0) {
    return res.status(400).json({
      success: false,
      message: "At least one specialization is required",
    });
  }

  if (parsedSpecs.length > DOCTOR_LIMITS.SPECIALIZATIONS_MAX_COUNT) {
    return res.status(400).json({
      success: false,
      message: `Maximum ${DOCTOR_LIMITS.SPECIALIZATIONS_MAX_COUNT} specializations allowed`,
    });
  }

  // Validate each specialization
  for (const spec of parsedSpecs) {
    if (!isNonEmptyString(spec)) {
      return res.status(400).json({
        success: false,
        message: "All specializations must be non-empty strings",
      });
    }

    if (spec.trim().length > DOCTOR_LIMITS.SPECIALIZATION_MAX) {
      return res.status(400).json({
        success: false,
        message: `Specialization cannot exceed ${DOCTOR_LIMITS.SPECIALIZATION_MAX} characters`,
      });
    }
  }

  // 🛡️ Replace original with sanitized array
  req.body.specializations = parsedSpecs.map((s) => s.trim());

  // 🏥 programs — optional (older admin screens don't send it → every program)
  if (req.body.programs !== undefined) {
    const programs = parsePrograms(req.body.programs);
    if (!programs) return rejectCreate(req, res, "Choose at least one program for this doctor");
    req.body.programs = programs;
  } else {
    req.body.programs = [...DOCTOR_PROGRAMS];
  }

  // ============================================
  // 📝 shortBio
  // ============================================
  // ============================================
  // 📝 shortBio (HTML — count visible chars only)
  // ============================================
  if (!isNonEmptyString(shortBio)) {
    return res.status(400).json({
      success: false,
      message: "Short bio is required",
    });
  }

  const visibleBioLength = countVisibleChars(shortBio);

  if (visibleBioLength === 0) {
    return res.status(400).json({
      success: false,
      message: "Short bio is required",
    });
  }

  if (visibleBioLength > DOCTOR_LIMITS.SHORT_BIO_MAX) {
    return res.status(400).json({
      success: false,
      message: `Short bio cannot exceed ${DOCTOR_LIMITS.SHORT_BIO_MAX} characters`,
    });
  }

  // 🛡️ Cap raw HTML length at ~10x visible to prevent abuse
  // (someone sending megabytes of HTML to encode 100 visible chars)
  if (shortBio.length > DOCTOR_LIMITS.SHORT_BIO_MAX * 10) {
    return res.status(400).json({
      success: false,
      message: "Short bio HTML too large",
    });
  }

  // ============================================
  // 📄 licenceNumber + licence document (required at onboarding)
  // ============================================
  const { licenceNumber } = req.body;
  if (typeof licenceNumber !== "string" || !licenceNumber.trim()) {
    return rejectCreate(req, res, "Licence number is required");
  }
  if (licenceNumber.trim().length > DOCTOR_LIMITS.LICENCE_NUMBER_MAX) {
    return rejectCreate(req, res, `Licence number cannot exceed ${DOCTOR_LIMITS.LICENCE_NUMBER_MAX} characters`);
  }
  req.body.licenceNumber = licenceNumber.trim();

  if (!req.files?.licenceDocument?.[0]) {
    return rejectCreate(req, res, "Licence document is required");
  }

  // ============================================
  // 🌍 country + timezone (required at onboarding)
  // ============================================
  const countryIso = typeof req.body.countryIso === "string" ? req.body.countryIso.trim().toUpperCase() : "";
  if (!/^[A-Z]{2}$/.test(countryIso)) {
    return rejectCreate(req, res, "Country is required");
  }
  const country = typeof req.body.country === "string" ? req.body.country.trim().slice(0, 80) : "";
  const timezone = typeof req.body.timezone === "string" ? req.body.timezone.trim() : "";
  if (!timezone) {
    return rejectCreate(req, res, "Timezone is required");
  }
  if (!isValidTimezone(timezone)) {
    return rejectCreate(req, res, "Invalid timezone");
  }
  req.body.countryIso = countryIso;
  req.body.country = country;
  req.body.timezone = timezone;

  // ============================================
  // 📧📱 email + mobile (required at onboarding — the login details are
  // emailed here, and the doctor can change both later in their profile)
  // ============================================
  const personalEmail = typeof req.body.personalEmail === "string" ? req.body.personalEmail.trim().toLowerCase() : "";
  if (!personalEmail) {
    return rejectCreate(req, res, "Email is required");
  }
  if (personalEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(personalEmail)) {
    return rejectCreate(req, res, "Enter a valid email address");
  }
  // "+<dial code> <number>", e.g. "+91 9876543210"
  const phone = typeof req.body.phone === "string" ? req.body.phone.trim().replace(/\s+/g, " ") : "";
  if (!phone) {
    return rejectCreate(req, res, "Mobile number is required");
  }
  if (!/^\+\d{1,4} \d{4,14}$/.test(phone)) {
    return rejectCreate(req, res, "Enter a valid mobile number");
  }
  req.body.personalEmail = personalEmail;
  req.body.phone = phone;

  // 💬 WhatsApp (optional) — same "+<dial code> <number>" shape; empty → phone is used
  const waError = normalizeDoctorWhatsApp(req);
  if (waError) return rejectCreate(req, res, waError);
  if (!req.body.whatsapp) delete req.body.whatsapp;

  // ✅ All checks passed
  next();
};

// ============================================
// ✏️ VALIDATE UPDATE DOCTOR
// ============================================

// 💬 Doctor WhatsApp number: "+<dial> <number>" or "" / null (cleared → phone used).
// Normalizes req.body.whatsapp in place; returns an error message or null.
const normalizeDoctorWhatsApp = (req) => {
  if (req.body.whatsapp === undefined) return null;
  const raw = req.body.whatsapp;
  if (raw === null || (typeof raw === "string" && !raw.trim())) {
    req.body.whatsapp = null;
    return null;
  }
  if (typeof raw !== "string") return "Enter a valid WhatsApp number";
  const wa = raw.trim().replace(/\s+/g, " ");
  if (!/^\+\d{1,4} \d{4,14}$/.test(wa)) return "Enter a valid WhatsApp number";
  req.body.whatsapp = wa;
  return null;
};

const validateUpdateDoctor = (req, res, next) => {
  const { fullName, domain, specializations, shortBio } = req.body;

  const waError = normalizeDoctorWhatsApp(req);
  if (waError) return res.status(400).json({ success: false, message: waError });

  // 🏥 programs — optional on update, but never empty when sent
  if (req.body.programs !== undefined) {
    const programs = parsePrograms(req.body.programs);
    if (!programs) {
      return res.status(400).json({ success: false, message: "Choose at least one program for this doctor" });
    }
    req.body.programs = programs;
  }

  // For updates, all fields are optional but if provided must be valid

  if (fullName !== undefined) {
    if (!isNonEmptyString(fullName)) {
      return res.status(400).json({
        success: false,
        message: "Full name cannot be empty",
      });
    }
    const trimmed = fullName.trim();
    if (
      trimmed.length < DOCTOR_LIMITS.FULL_NAME_MIN ||
      trimmed.length > DOCTOR_LIMITS.FULL_NAME_MAX
    ) {
      return res.status(400).json({
        success: false,
        message: `Full name must be between ${DOCTOR_LIMITS.FULL_NAME_MIN} and ${DOCTOR_LIMITS.FULL_NAME_MAX} characters`,
      });
    }
    if (!/^[a-zA-Z\u00C0-\u017F\s.''-]+$/.test(trimmed)) {
      return res.status(400).json({
        success: false,
        message: "Full name contains invalid characters",
      });
    }
  }

  if (domain !== undefined) {
    if (!isNonEmptyString(domain) || domain.trim().length > DOCTOR_LIMITS.DOMAIN_MAX) {
      return res.status(400).json({
        success: false,
        message: "Invalid domain",
      });
    }
  }

  if (specializations !== undefined) {
    let parsedSpecs = specializations;

    if (typeof specializations === "string") {
      try {
        parsedSpecs = JSON.parse(specializations);
      } catch {
        parsedSpecs = specializations.split(",").map((s) => s.trim()).filter(Boolean);
      }
    }

    if (!Array.isArray(parsedSpecs) || parsedSpecs.length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one specialization is required",
      });
    }

    if (parsedSpecs.length > DOCTOR_LIMITS.SPECIALIZATIONS_MAX_COUNT) {
      return res.status(400).json({
        success: false,
        message: `Maximum ${DOCTOR_LIMITS.SPECIALIZATIONS_MAX_COUNT} specializations allowed`,
      });
    }

    req.body.specializations = parsedSpecs
      .filter(isNonEmptyString)
      .map((s) => s.trim());
  }

  if (shortBio !== undefined) {
    if (!isNonEmptyString(shortBio)) {
      return res.status(400).json({
        success: false,
        message: "Short bio cannot be empty",
      });
    }

    const visibleBioLength = countVisibleChars(shortBio);

    if (visibleBioLength === 0) {
      return res.status(400).json({
        success: false,
        message: "Short bio is required",
      });
    }

    if (visibleBioLength > DOCTOR_LIMITS.SHORT_BIO_MAX) {
      return res.status(400).json({
        success: false,
        message: `Short bio cannot exceed ${DOCTOR_LIMITS.SHORT_BIO_MAX} characters`,
      });
    }

    // 🛡️ Prevent HTML payload abuse
    if (shortBio.length > DOCTOR_LIMITS.SHORT_BIO_MAX * 10) {
      return res.status(400).json({
        success: false,
        message: "Short bio HTML too large",
      });
    }
  }

  // ============================================
  // 📄 licenceNumber (optional)
  // ============================================
  const { licenceNumber } = req.body;
  if (licenceNumber !== undefined && licenceNumber !== null && licenceNumber !== "") {
    if (typeof licenceNumber !== "string" || licenceNumber.trim().length > DOCTOR_LIMITS.LICENCE_NUMBER_MAX) {
      return res.status(400).json({
        success: false,
        message: `Licence number cannot exceed ${DOCTOR_LIMITS.LICENCE_NUMBER_MAX} characters`,
      });
    }
    req.body.licenceNumber = licenceNumber.trim();
  }

  // ============================================
  // 🌟 FEATURING FIELDS
  // ============================================
  const { isFeatured, featuredUntil } = req.body;

  if (isFeatured !== undefined) {
    // Accept boolean or string "true"/"false" (multipart sends strings)
    if (typeof isFeatured === "string") {
      req.body.isFeatured = isFeatured === "true";
    } else if (typeof isFeatured !== "boolean") {
      return res.status(400).json({
        success: false,
        message: "isFeatured must be a boolean",
      });
    }
  }

  if (featuredUntil !== undefined && featuredUntil !== null && featuredUntil !== "") {
    // Empty string means permanent → convert to null
    const date = new Date(featuredUntil);
    if (isNaN(date.getTime())) {
      return res.status(400).json({
        success: false,
        message: "featuredUntil must be a valid date",
      });
    }
    req.body.featuredUntil = date;
  } else if (featuredUntil === null || featuredUntil === "") {
    req.body.featuredUntil = null; // Permanent
  }

  next();
};

// ============================================
// 🆔 VALIDATE OBJECT ID PARAM
// ============================================

const validateDoctorId = (req, res, next) => {
  const { id } = req.params;

  if (!isValidObjectId(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid doctor ID",
    });
  }

  next();
};

// ============================================
// 🔍 VALIDATE LIST QUERY PARAMS
// ============================================

const validateListQuery = (req, res, next) => {
  const { page, limit, search, status } = req.query;

  if (page !== undefined) {
    const parsed = parseInt(page, 10);
    if (isNaN(parsed) || parsed < 1) {
      return res.status(400).json({
        success: false,
        message: "Invalid page number",
      });
    }
  }

  if (limit !== undefined) {
    const parsed = parseInt(limit, 10);
    if (isNaN(parsed) || parsed < 1 || parsed > 50) {
      return res.status(400).json({
        success: false,
        message: "Limit must be between 1 and 50",
      });
    }
  }

  if (search !== undefined && typeof search === "string" && search.length > 100) {
    return res.status(400).json({
      success: false,
      message: "Search query too long",
    });
  }

  if (status !== undefined && !["all", "active", "inactive"].includes(status)) {
    return res.status(400).json({
      success: false,
      message: "Status must be one of: all, active, inactive",
    });
  }

  next();
};

// ============================================
// ✅ VALIDATE LICENCE APPROVAL
// ============================================

const validateLicenceApproval = (req, res, next) => {
  const { approved } = req.body;

  if (typeof approved !== "boolean") {
    return res.status(400).json({
      success: false,
      message: "'approved' must be true or false",
    });
  }

  next();
};

// ============================================
// 📦 EXPORTS
// ============================================

module.exports = {
  validateCreateDoctor,
  validateUpdateDoctor,
  validateDoctorId,
  validateListQuery,
  validateLicenceApproval,
};