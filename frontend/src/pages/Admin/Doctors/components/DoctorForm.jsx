/**
 * ADMIN MODULE — Doctor Form
 * Reusable form component for creating and editing doctors.
 * Matches Figma design exactly.
 *
 * Features:
 *  - Photo upload (circular)
 *  - Full name, domain (chips), specializations (chips), short bio
 *  - Character counter for bio
 *  - Loading dropdown options on mount
 *  - Form validation before submit
 *  - Disabled state during submission
 *
 * Used by: AddDoctor + (future) EditDoctor pages
 */

import React, { useState, useEffect, useMemo } from "react";
import { User, Mail } from "lucide-react";
import toast from "react-hot-toast";
import ReactQuill from "react-quill-new";
import "react-quill-new/dist/quill.snow.css";
import DOMPurify from "dompurify";

import PhotoUploader from "./PhotoUploader";
import LicenceUploader from "./LicenceUploader";
import { loadCountriesWithTimezones } from "../../../../data/location";
import ChipsInput from "./ChipsInput";
import CountryCodeSelect from "../../../../components/common/CountryCodeSelect";
import { COUNTRIES, DEFAULT_COUNTRY } from "../../../../data/countries";
import { parseStoredPhone } from "../../../../utils/phone";
import { fetchDoctorOptions } from "../../../../services/doctorService";
import { DOCTOR_PROGRAMS, ALL_PROGRAM_IDS } from "../../../../utils/doctorPrograms";

// 📏 Field constraints (mirror backend limits)
const LIMITS = {
  FULL_NAME_MIN: 3,
  FULL_NAME_MAX: 100,
  DOMAIN_MAX: 50,
  SPECS_MIN: 1,
  SPECS_MAX: 10,
  BIO_MAX: 500,
  LICENCE_NUMBER_MAX: 50,
};

// 🧮 Count visible chars in HTML (excludes tags, attributes)
const countVisibleChars = (html) => {
  if (!html) return 0;
  const textOnly = html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ");
  return textOnly.trim().length;
};

// 🛡️ Sanitize HTML to prevent XSS
const sanitizeHtml = (dirty) => {
  return DOMPurify.sanitize(dirty, {
    ALLOWED_TAGS: [
      "p",
      "br",
      "strong",
      "em",
      "u",
      "s",
      "ol",
      "ul",
      "li",
      "a",
      "blockquote",
    ],
    ALLOWED_ATTR: ["href", "target", "rel"],
  });
};

// 🎛️ React Quill toolbar configuration (minimal — matches our needs)
const QUILL_MODULES = {
  toolbar: [
    ["bold", "italic", "underline"],
    [{ list: "ordered" }, { list: "bullet" }],
    ["link"],
    ["clean"],
  ],
};

const QUILL_FORMATS = ["bold", "italic", "underline", "list", "bullet", "link"];

const DoctorForm = ({
  initialValues = {},
  onSubmit,
  onCancel,
  submitting = false,
  submitLabel = "Onboard Doctor",
  existingPhotoUrl = null,
  existingLicenceNumber = null,
  existingLicenceDocumentName = null,
  requireLicence = false, // Add Doctor: licence number + document mandatory
  showLocation = false, // Add Doctor: country + timezone fields
  showContact = false, // Add Doctor: email + mobile (the login details are emailed there)
}) => {
  // ============================================
  // 📝 FORM STATE
  // ============================================
  const [form, setForm] = useState({
    fullName: initialValues.fullName || "",
    domain: initialValues.domain ? [initialValues.domain] : [], // Domain stored as single-item array for ChipsInput reuse
    specializations: initialValues.specializations || [],
    // a doctor added before programs existed shows everywhere → all ticked
    programs:
      Array.isArray(initialValues.programs) && initialValues.programs.length
        ? ALL_PROGRAM_IDS.filter((p) => initialValues.programs.includes(p))
        : [...ALL_PROGRAM_IDS],
    shortBio: initialValues.shortBio || "",
    photo: null, // File object (only set when user picks new file)
    photoRemoved: false,
    licenceNumber: existingLicenceNumber || "",
    licenceDocument: null, // File object (only set when admin picks a new one)
    licenceDocumentRemoved: false,
    countryIso: "",
    country: "",
    timezone: "",
    personalEmail: "",
    phone: "", // national number, digits only
  });

  // 📱 dial code for the mobile — follows the doctor's country until changed by hand
  const [phoneCountry, setPhoneCountry] = useState(DEFAULT_COUNTRY);
  const [phoneCountryTouched, setPhoneCountryTouched] = useState(false);

  // 💬 WhatsApp number (optional) — empty means messages go to the mobile number
  const initialWa = parseStoredPhone(initialValues.whatsapp || "");
  const [waCountry, setWaCountry] = useState(initialWa.country);
  const [waNumber, setWaNumber] = useState(initialWa.number);

  // 🌍 Countries (+ their timezones) — only loaded on the onboarding form
  const [countries, setCountries] = useState([]);
  const [countriesLoading, setCountriesLoading] = useState(false);

  useEffect(() => {
    if (!showLocation) return;
    let active = true;
    setCountriesLoading(true);
    loadCountriesWithTimezones()
      .then((list) => active && setCountries(list))
      .catch(() => active && toast.error("Failed to load countries"))
      .finally(() => active && setCountriesLoading(false));
    return () => {
      active = false;
    };
  }, [showLocation]);

  const selectedCountry = countries.find((c) => c.code === form.countryIso) || null;
  // fall back to every zone if a country has none listed
  const zoneOptions = selectedCountry
    ? selectedCountry.timezones.length
      ? selectedCountry.timezones
      : (typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []).map((z) => ({ zone: z, label: z }))
    : [];

  // picking a country auto-selects its timezone when it has only one
  const handleCountry = (code) => {
    const c = countries.find((x) => x.code === code);
    if (!phoneCountryTouched) {
      const dial = COUNTRIES.find((x) => x.iso2 === code);
      if (dial) setPhoneCountry(dial);
    }
    setForm((prev) => ({
      ...prev,
      countryIso: code,
      country: c?.name || "",
      timezone: c && c.timezones.length === 1 ? c.timezones[0].zone : "",
    }));
  };

  // ============================================
  // 📦 DROPDOWN OPTIONS (loaded from backend)
  // ============================================
  const [options, setOptions] = useState({
    domains: [],
    specializations: [],
  });
  const [optionsLoading, setOptionsLoading] = useState(true);

  // ============================================
  // 📥 LOAD OPTIONS ON MOUNT
  // ============================================
  useEffect(() => {
    let isMounted = true;

    const loadOptions = async () => {
      try {
        const data = await fetchDoctorOptions();
        if (!isMounted) return;
        setOptions({
          domains: data.domains || [],
          specializations: data.specializations || [],
        });
      } catch (err) {
        if (!isMounted) return;
        toast.error("Failed to load form options");
      } finally {
        if (isMounted) setOptionsLoading(false);
      }
    };

    loadOptions();
    return () => {
      isMounted = false;
    };
  }, []);

  // ============================================
  // ✏️ FIELD CHANGE HANDLERS
  // ============================================
  const handleField = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  // 🏥 Domain — only allow ONE value (use ChipsInput but cap at 1)
  const handleDomainChange = (newValues) => {
    // Take only the most recent value
    const lastValue =
      newValues.length > 0 ? [newValues[newValues.length - 1]] : [];
    setForm((prev) => ({ ...prev, domain: lastValue }));
  };

  // ============================================
  // ✅ VALIDATION
  // ============================================
  const validateForm = () => {
    const trimmedName = form.fullName.trim();

    if (!trimmedName) {
      toast.error("Full name is required");
      return false;
    }

    if (trimmedName.length < LIMITS.FULL_NAME_MIN) {
      toast.error(
        `Full name must be at least ${LIMITS.FULL_NAME_MIN} characters`,
      );
      return false;
    }

    if (trimmedName.length > LIMITS.FULL_NAME_MAX) {
      toast.error(`Full name cannot exceed ${LIMITS.FULL_NAME_MAX} characters`);
      return false;
    }

    if (!/^[a-zA-Z\u00C0-\u017F\s.''-]+$/.test(trimmedName)) {
      toast.error("Full name contains invalid characters");
      return false;
    }

    if (form.domain.length === 0) {
      toast.error("Domain is required");
      return false;
    }

    if (form.specializations.length < LIMITS.SPECS_MIN) {
      toast.error("At least one specialization is required");
      return false;
    }

    if (form.specializations.length > LIMITS.SPECS_MAX) {
      toast.error(`Maximum ${LIMITS.SPECS_MAX} specializations allowed`);
      return false;
    }

    if (!form.programs.length) {
      toast.error("Choose at least one program for this doctor");
      return false;
    }

    const visibleChars = countVisibleChars(form.shortBio);

    if (visibleChars === 0) {
      toast.error("Short bio is required");
      return false;
    }

    if (visibleChars > LIMITS.BIO_MAX) {
      toast.error(`Bio cannot exceed ${LIMITS.BIO_MAX} characters`);
      return false;
    }

    // 📄 Licence — mandatory when onboarding a new doctor
    if (requireLicence && !form.licenceNumber.trim()) {
      toast.error("Licence number is required");
      return false;
    }
    if (requireLicence && !(form.licenceDocument instanceof File)) {
      toast.error("Licence document is required");
      return false;
    }

    // 🌍 Country + timezone — mandatory when onboarding
    if (showLocation && !form.countryIso) {
      toast.error("Country is required");
      return false;
    }
    if (showLocation && !form.timezone) {
      toast.error("Timezone is required");
      return false;
    }

    // 📧📱 Email + mobile — mandatory when onboarding
    if (showContact) {
      const email = form.personalEmail.trim();
      if (!email) {
        toast.error("Email is required");
        return false;
      }
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        toast.error("Enter a valid email address");
        return false;
      }
      if (!form.phone) {
        toast.error("Mobile number is required");
        return false;
      }
      const okLength = form.phone.length >= phoneCountry.min && form.phone.length <= phoneCountry.max;
      const okPattern = phoneCountry.pattern ? new RegExp(phoneCountry.pattern).test(form.phone) : true;
      if (!okLength || !okPattern) {
        toast.error(`Enter a valid mobile number for ${phoneCountry.name}`);
        return false;
      }
    }

    // 💬 WhatsApp — optional, but must be a valid number when given
    if (waNumber) {
      const okLength = waNumber.length >= waCountry.min && waNumber.length <= waCountry.max;
      const okPattern = waCountry.pattern ? new RegExp(waCountry.pattern).test(waNumber) : true;
      if (!okLength || !okPattern) {
        toast.error(`Enter a valid WhatsApp number for ${waCountry.name}`);
        return false;
      }
    }

    // 📄 Licence number — must fit the limit if provided
    if (form.licenceNumber.trim().length > LIMITS.LICENCE_NUMBER_MAX) {
      toast.error(`Licence number cannot exceed ${LIMITS.LICENCE_NUMBER_MAX} characters`);
      return false;
    }

    return true;
  };

  // ============================================
  // 📤 SUBMIT
  // ============================================
  const handleSubmit = (e) => {
    e.preventDefault();
    if (submitting) return;

    if (!validateForm()) return;

    // Convert form state into payload shape
    onSubmit({
      fullName: form.fullName.trim(),
      domain: form.domain[0],
      specializations: form.specializations,
      programs: ALL_PROGRAM_IDS.filter((p) => form.programs.includes(p)),
      shortBio: sanitizeHtml(form.shortBio), // 🛡️ Strip dangerous HTML
      photo: form.photo,
      photoRemoved: form.photoRemoved,
      licenceNumber: form.licenceNumber.trim(),
      licenceDocument: form.licenceDocument,
      licenceDocumentRemoved: form.licenceDocumentRemoved,
      ...(showLocation
        ? { countryIso: form.countryIso, country: form.country, timezone: form.timezone }
        : {}),
      ...(showContact
        ? { personalEmail: form.personalEmail.trim().toLowerCase(), phone: `+${phoneCountry.dialCode} ${form.phone}` }
        : {}),
      // 💬 "" clears it on edit (messages then go to the mobile number)
      whatsapp: waNumber ? `+${waCountry.dialCode} ${waNumber}` : "",
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6" noValidate>
      {/* ============================================ */}
      {/* 🏷️ FORM CARD                                  */}
      {/* ============================================ */}
      <div
        className="
          bg-white rounded-2xl border border-gray-100
          shadow-[0_1px_3px_rgba(16,24,40,0.04)]
          p-6 sm:p-8
        "
      >
        {/* 📋 Section header */}
        <div className="flex items-center gap-3 pb-5 mb-6 border-b border-gray-100">
          <div className="w-10 h-10 rounded-lg bg-indigo-50 flex items-center justify-center">
            <User size={18} className="text-indigo-500" />
          </div>
          <h2 className="text-base font-bold text-gray-900">
            Create Doctor Profile
          </h2>
        </div>

        {/* 📷 Photo */}
        <div className="mb-8">
          <label className="block text-sm font-medium text-gray-700 mb-3">
            Professional Photo
          </label>

          <div className="flex justify-center">
            <PhotoUploader
              value={form.photo}
              onChange={(file, meta = {}) => {
                // 🖼️ Update both photo and removed flag from PhotoUploader
                setForm((prev) => ({
                  ...prev,
                  photo: file,
                  photoRemoved: meta.removed || false,
                }));
              }}
              existingUrl={existingPhotoUrl}
              disabled={submitting}
            />
          </div>
        </div>

        <div className="space-y-5">
          {/* 👤 Full Name */}
          <div>
            <label
              htmlFor="fullName"
              className="block text-sm font-medium text-gray-700 mb-2"
            >
              Full Name <span className="text-red-500">*</span>
            </label>
            <input
              id="fullName"
              type="text"
              value={form.fullName}
              onChange={(e) => handleField("fullName", e.target.value)}
              disabled={submitting}
              maxLength={LIMITS.FULL_NAME_MAX}
              placeholder="e.g., Dr. Sarah Johnson"
              className="
                w-full px-4 py-3
                bg-white border border-gray-200 rounded-xl
                text-sm text-gray-900 placeholder-gray-400
                focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500
                disabled:bg-gray-50 disabled:cursor-not-allowed
                transition-colors
              "
            />
          </div>

          {/* 📧📱 Email + mobile (onboarding only) */}
          {showContact && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="doctorEmail" className="block text-sm font-medium text-gray-700 mb-2">
                  Email <span className="text-red-500">*</span>
                </label>
                <input
                  id="doctorEmail"
                  type="email"
                  autoComplete="off"
                  value={form.personalEmail}
                  onChange={(e) => handleField("personalEmail", e.target.value)}
                  disabled={submitting}
                  maxLength={254}
                  placeholder="doctor@example.com"
                  className="w-full px-4 py-3 bg-white border border-gray-200 rounded-xl text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 disabled:bg-gray-50 disabled:cursor-not-allowed transition-colors"
                />
                <p className="mt-1.5 text-xs text-gray-400 flex items-start gap-1">
                  <Mail size={12} className="mt-0.5 flex-shrink-0" />
                  The login details are emailed here.
                </p>
              </div>
              <div>
                <label htmlFor="doctorPhone" className="block text-sm font-medium text-gray-700 mb-2">
                  Mobile Number <span className="text-red-500">*</span>
                </label>
                <div className="flex items-stretch gap-2">
                  <CountryCodeSelect
                    value={phoneCountry}
                    onChange={(c) => {
                      setPhoneCountry(c);
                      setPhoneCountryTouched(true);
                      setForm((prev) => ({ ...prev, phone: prev.phone.slice(0, c.max) }));
                    }}
                    buttonClassName="h-full px-3 border border-gray-200 rounded-xl bg-white flex items-center gap-1.5 text-sm text-gray-700 hover:bg-gray-50 transition-colors"
                  />
                  <input
                    id="doctorPhone"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="off"
                    value={form.phone}
                    onChange={(e) => handleField("phone", e.target.value.replace(/\D/g, "").slice(0, phoneCountry.max))}
                    disabled={submitting}
                    placeholder="Mobile number"
                    className="flex-1 min-w-0 px-4 py-3 bg-white border border-gray-200 rounded-xl text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 disabled:bg-gray-50 disabled:cursor-not-allowed transition-colors"
                  />
                </div>
                <p className="mt-1.5 text-xs text-gray-400">The doctor can change both later in their profile.</p>
              </div>
            </div>
          )}

          {/* 💬 WhatsApp number (optional, add + edit) */}
          <div className="sm:max-w-[calc(50%-0.5rem)]">
            <div className="flex items-center justify-between gap-2 mb-2">
              <label htmlFor="doctorWhatsapp" className="block text-sm font-medium text-gray-700">
                WhatsApp Number
              </label>
              {showContact && form.phone && (
                <button
                  type="button"
                  onClick={() => {
                    setWaCountry(phoneCountry);
                    setWaNumber(form.phone);
                  }}
                  disabled={submitting}
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 disabled:opacity-50"
                >
                  Same as mobile
                </button>
              )}
            </div>
            <div className="flex items-stretch gap-2">
              <CountryCodeSelect
                value={waCountry}
                onChange={(c) => {
                  setWaCountry(c);
                  setWaNumber((prev) => prev.slice(0, c.max));
                }}
                buttonClassName="h-full px-3 border border-gray-200 rounded-xl bg-white flex items-center gap-1.5 text-sm text-gray-700 hover:bg-gray-50 transition-colors"
              />
              <input
                id="doctorWhatsapp"
                type="tel"
                inputMode="numeric"
                autoComplete="off"
                value={waNumber}
                onChange={(e) => setWaNumber(e.target.value.replace(/\D/g, "").slice(0, waCountry.max))}
                disabled={submitting}
                placeholder="WhatsApp number"
                className="flex-1 min-w-0 px-4 py-3 bg-white border border-gray-200 rounded-xl text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 disabled:bg-gray-50 disabled:cursor-not-allowed transition-colors"
              />
            </div>
            <p className="mt-1.5 text-xs text-gray-400">
              Optional. Appointment and meeting-link messages go here; if empty, they go to the mobile number.
            </p>
          </div>

          {/* 🏥 Domain */}
          <div>
            <ChipsInput
              label="Domain"
              required
              values={form.domain}
              onChange={handleDomainChange}
              options={options.domains}
              placeholder={
                optionsLoading
                  ? "Loading domains..."
                  : "Select or type domain..."
              }
              maxItems={1}
              helperText="Pick from list or type your own (one domain only)"
            />
          </div>

          {/* 🎯 Specializations */}
          <div>
            <ChipsInput
              label="Specialization"
              required
              values={form.specializations}
              onChange={(vals) => handleField("specializations", vals)}
              options={options.specializations}
              placeholder={
                optionsLoading
                  ? "Loading specializations..."
                  : "Add specializations..."
              }
              maxItems={LIMITS.SPECS_MAX}
              helperText="Add multiple specializations or type your own"
            />
          </div>

          {/* 🏥 Programs this doctor appears in */}
          <fieldset>
            <legend className="block text-sm font-medium text-gray-700 mb-1">
              Show this doctor in <span className="text-red-500">*</span>
            </legend>
            <p className="text-xs text-gray-500 mb-3">
              Patients of the ticked programs can see and book this doctor. Pick one or more.
            </p>
            <div className="flex flex-wrap gap-2">
              {DOCTOR_PROGRAMS.map((p) => {
                const on = form.programs.includes(p.id);
                return (
                  <label
                    key={p.id}
                    className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-sm font-medium cursor-pointer select-none transition-colors ${
                      on ? "bg-indigo-50 border-indigo-300 text-indigo-700" : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() =>
                        setForm((prev) => ({
                          ...prev,
                          programs: on ? prev.programs.filter((x) => x !== p.id) : [...prev.programs, p.id],
                        }))
                      }
                      className="h-4 w-4 accent-indigo-600"
                    />
                    {p.label}
                  </label>
                );
              })}
            </div>
            <div className="mt-2 flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => setForm((prev) => ({ ...prev, programs: [...ALL_PROGRAM_IDS] }))}
                className="font-semibold text-indigo-600 hover:underline"
              >
                Select all
              </button>
              {!form.programs.length && <span className="text-red-600">Choose at least one program.</span>}
            </div>
          </fieldset>

          {/* 📝 Short Bio */}
          {/* 📝 Short Bio — Rich Text Editor */}
          <div>
            <label
              htmlFor="shortBio"
              className="block text-sm font-medium text-gray-700 mb-2"
            >
              Short Bio / Expertise <span className="text-red-500">*</span>
            </label>

            <div
              className={`
                quill-wrapper
                bg-white border border-gray-200 rounded-xl overflow-hidden
                focus-within:border-indigo-500 focus-within:ring-1 focus-within:ring-indigo-500
                transition-colors
                ${submitting ? "opacity-60 pointer-events-none" : ""}
              `}
            >
              <ReactQuill
                theme="snow"
                value={form.shortBio}
                onChange={(value) => handleField("shortBio", value)}
                modules={QUILL_MODULES}
                formats={QUILL_FORMATS}
                placeholder="Brief description of qualifications, experience, and areas of expertise..."
                readOnly={submitting}
              />
            </div>

            <div className="mt-1.5 flex items-center justify-between">
              <p className="text-xs text-gray-400">
                Use <strong>B</strong>, <em>I</em>, lists, or links for
                formatting
              </p>
              <span
                className={`text-xs ${
                  countVisibleChars(form.shortBio) > LIMITS.BIO_MAX * 0.9
                    ? "text-orange-500"
                    : "text-gray-400"
                }`}
              >
                {countVisibleChars(form.shortBio)} / {LIMITS.BIO_MAX} characters
              </span>
            </div>
          </div>

          {/* 📄 Licence — optional here; the doctor is required to provide
              it themselves during profile completion if it's still missing. */}
          <div>
            <label
              htmlFor="licenceNumber"
              className="block text-sm font-medium text-gray-700 mb-2"
            >
              Licence Number{" "}
              {requireLicence ? (
                <span className="text-red-500">*</span>
              ) : (
                <span className="text-gray-400 font-normal">(optional)</span>
              )}
            </label>
            <input
              id="licenceNumber"
              type="text"
              value={form.licenceNumber}
              onChange={(e) => handleField("licenceNumber", e.target.value)}
              disabled={submitting}
              maxLength={LIMITS.LICENCE_NUMBER_MAX}
              placeholder="e.g., MCI-12345"
              className="
                w-full px-4 py-3
                bg-white border border-gray-200 rounded-xl
                text-sm text-gray-900 placeholder-gray-400
                focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500
                disabled:bg-gray-50 disabled:cursor-not-allowed
                transition-colors
              "
            />
            {!requireLicence && (
              <p className="mt-1.5 text-xs text-gray-400">
                If left blank, the doctor will be asked to provide this when they complete their profile.
              </p>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Licence Document{" "}
              {requireLicence ? (
                <span className="text-red-500">*</span>
              ) : (
                <span className="text-gray-400 font-normal">(optional)</span>
              )}
            </label>
            <LicenceUploader
              value={form.licenceDocument}
              onChange={(file, meta = {}) => {
                setForm((prev) => ({
                  ...prev,
                  licenceDocument: file,
                  licenceDocumentRemoved: meta.removed || false,
                }));
              }}
              existingName={existingLicenceDocumentName}
              disabled={submitting}
            />
          </div>

          {/* 🌍 Country + Timezone (onboarding only) */}
          {showLocation && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="doctorCountry" className="block text-sm font-medium text-gray-700 mb-2">
                  Country <span className="text-red-500">*</span>
                </label>
                <select
                  id="doctorCountry"
                  value={form.countryIso}
                  onChange={(e) => handleCountry(e.target.value)}
                  disabled={submitting || countriesLoading}
                  className="w-full px-4 py-3 bg-white border border-gray-200 rounded-xl text-sm text-gray-900 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 disabled:bg-gray-50 disabled:cursor-not-allowed transition-colors"
                >
                  <option value="">{countriesLoading ? "Loading countries..." : "Select country"}</option>
                  {countries.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="doctorTimezone" className="block text-sm font-medium text-gray-700 mb-2">
                  Timezone <span className="text-red-500">*</span>
                </label>
                <select
                  id="doctorTimezone"
                  value={form.timezone}
                  onChange={(e) => handleField("timezone", e.target.value)}
                  disabled={submitting || !form.countryIso}
                  className="w-full px-4 py-3 bg-white border border-gray-200 rounded-xl text-sm text-gray-900 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 disabled:bg-gray-50 disabled:cursor-not-allowed transition-colors"
                >
                  <option value="">{form.countryIso ? "Select timezone" : "Select a country first"}</option>
                  {zoneOptions.map((z) => (
                    <option key={z.zone} value={z.zone}>
                      {z.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1.5 text-xs text-gray-400">
                  {selectedCountry && selectedCountry.timezones.length === 1
                    ? "Set automatically from the country."
                    : "Used to show the doctor's availability and appointment times correctly."}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ============================================ */}
      {/* 🎯 ACTION BUTTONS                            */}
      {/* ============================================ */}
      <div
        className="
          bg-white rounded-2xl border border-gray-100
          shadow-[0_1px_3px_rgba(16,24,40,0.04)]
          p-4 sm:p-5
          flex flex-col sm:flex-row gap-3 sm:justify-between
        "
      >
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="
            px-6 py-2.5 rounded-xl
            bg-white border border-gray-200
            text-sm font-semibold text-gray-700
            hover:bg-gray-50
            disabled:opacity-50 disabled:cursor-not-allowed
            transition-colors
          "
        >
          Cancel
        </button>

        <button
          type="submit"
          disabled={submitting}
          className="
            px-6 py-2.5 rounded-xl
            bg-indigo-600 hover:bg-indigo-700
            disabled:bg-indigo-400 disabled:cursor-not-allowed
            text-sm font-semibold text-white
            shadow-sm shadow-indigo-200
            transition-colors
            flex items-center justify-center gap-2
          "
        >
          {submitting && (
            <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
          )}
          {submitting ? "Saving..." : submitLabel}
        </button>
      </div>
    </form>
  );
};

export default DoctorForm;
