// models/User.js

const mongoose = require("mongoose");
const { DEFAULT_TIMEZONE, isValidTimezone } = require("../utils/timezone");

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true, // 🔥 normalize
      trim: true,
      index: true,
      match: [/^\S+@\S+\.\S+$/, "Invalid email format"],
    },

    password: {
      type: String,
      required: [
        function () {
          return this.provider === "local";
        },
        "Password is required",
      ],
      minlength: [8, "Password must be at least 8 characters"],
      select: false,
    },

   phone: {
      type: String,
      required: [
        function () {
          return this.provider === "local";
        },
        "Phone is required",
      ],
      // 🌍 National number only (no country code) — length varies by
      // country (e.g. 7 digits in Fiji, 11 in China), so this just guards
      // against garbage. Per-country exactness is enforced on the frontend.
      match: [/^[0-9]{4,14}$/, "Invalid phone number"],
    },

    // 🌍 Dial code of the country the user selected at signup, e.g. "+91".
    // Defaults to India to match every account created before this field
    // existed.
    countryCode: {
      type: String,
      default: "+91",
      trim: true,
    },

    provider: {
      type: String,
      enum: ["local", "google"],
      default: "local",
      index: true,
    },

    googleId: {
      type: String,
      default: null,
      index: true,
    },

    isVerified: {
      type: Boolean,
      default: false,
    },

    // Profile Step 1
    fullName: {
      type: String,
      trim: true,
      minlength: [3, "Full name too short"],
      maxlength: [50, "Full name too long"],
      match: [/^[a-zA-Z\s]+$/, "Only letters allowed"],
    },

    nickName: {
      type: String,
      trim: true,
      minlength: [2, "Nickname too short"],
      maxlength: [30, "Nickname too long"],
      match: [/^[a-zA-Z0-9_]+$/, "Only letters, numbers, underscore"],
    },

    // Profile Step 2
    dob: {
      type: Date,
      validate: {
        validator: function (value) {
          return value < new Date(); // no future date
        },
        message: "DOB must be in the past",
      },
    },

    country: {
      type: String,
      trim: true,
      minlength: [2, "Country name too short"],
      match: [/^[\p{L}\s.'-]+$/u, "Invalid country"],
    },

    // 🌍 ISO2 of `country` (e.g. "IN") — the reliable key for mapping to
    // currency later; `country` stays the display name for backward
    // compatibility with profiles saved before this field existed.
    countryIso: {
      type: String,
      trim: true,
      uppercase: true,
      default: "",
    },

    state: {
      type: String,
      trim: true,
      minlength: [2, "State name too short"],
      match: [/^[\p{L}\s.'-]+$/u, "Invalid state"],
    },

    city: {
      type: String,
      trim: true,
      minlength: [2, "City name too short"],
      match: [/^[\p{L}\s.'-]+$/u, "Invalid city"],
    },

    // 📮 Pincode / postal code for `city` — format + (India) existence and
    // state checked in utils/postalCode.js before it's saved. Empty for
    // older profiles and for countries without postal codes.
    pincode: {
      type: String,
      trim: true,
      uppercase: true,
      default: "",
      maxlength: [10, "Invalid pincode"],
      match: [/^[A-Z0-9 -]*$/, "Invalid pincode"],
    },
    whatsapp: {
      type: String,
      trim: true,
      default: "",
      match: [/^\+?[0-9\s-]{0,20}$/, "Invalid whatsapp number"],
    },

    // 💬 WhatsApp number for notifications — dial code + number, digits only
    // (e.g. "919876543210"). Asked in a popup at booking / plan purchase and
    // editable in My Profile. Empty → messages go to the phone number instead
    // (utils/whatsappRecipient.js). NOTE: `whatsapp` above is, despite its
    // name, the profile MOBILE number — this is the separate WhatsApp one.
    whatsappNumber: {
      type: String,
      trim: true,
      default: "",
      match: [/^(\d{8,15})?$/, "Invalid WhatsApp number"],
    },

    // ============================================
    // 🌍 TIMEZONE (for appointment/notification display)
    // ============================================
    // Auto-captured from the browser on signup/login (Intl API); editable
    // in profile. Defaults to the company's home zone so nothing changes
    // for existing India-based users until they're detected otherwise.
    timezone: {
      type: String,
      trim: true,
      default: DEFAULT_TIMEZONE,
      validate: [isValidTimezone, "Invalid timezone"],
    },

    profilePhoto: {
      type: String,
      default: "",
    },
    // Free appointment credits earned when a doctor cancels their booking
    freeAppointmentCredits: {
      type: Number,
      default: 0,
      min: 0,
    },

    // Free doctor consultations granted by a paid subscription plan, PER PROGRAM.
    // e.g. { yogat20: 4, diabmukt: 1 }. Each program's credits are independent.
    // (3mo→1, 6mo→2, 12mo→4; weekly: floor(weeks/12)). Consumed before cancel credits.
    planFreeConsults: {
      type: Map,
      of: Number,
      default: {},
    },
    // 🎂 Last year (e.g. "2026") a birthday wish was sent — prevents duplicate sends
    lastBirthdayWishOn: {
      type: String,
      default: null,
    },

    // 🔗 Unique referral code for THIS user's invite link (generated lazily)
    referralCode: {
      type: String,
      default: null,
      unique: true,
      sparse: true, // allows many nulls while keeping non-null values unique
      index: true,
    },

    // 👥 The referralCode of whoever referred this user (set once at signup)
    referredBy: {
      type: String,
      default: null,
      index: true,
    },

    // 🎁 Free consultations already ISSUED for referrals (1 per 3 successful
    // referrals). Earned = floor(successful / 3); the gap is issued as cards
    // when the member has Yoga T20 plan time to use them (referralReward.service).
    referralConsultsIssued: {
      type: Number,
      default: 0,
      min: 0,
    },

    // 🔄 Admin-controlled status
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },

    // 🚩 Flagged users — set when a super admin deactivates this account
    // with a reason, per the client spec: deactivation must capture why,
    // and that reason is what the user is told in their notification.
    // Cleared when the account is reactivated.
    flagged: {
      type: Boolean,
      default: false,
      index: true,
    },
    flagReason: {
      type: String,
      trim: true,
      default: "",
    },
    flagDescription: {
      type: String,
      trim: true,
      maxlength: [500, "Description must be 500 characters or fewer"],
      default: "",
    },
    flaggedAt: {
      type: Date,
      default: null,
    },
    flaggedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },

    // 🗑️ Trash (super admin) — see services/userTrash.service.js.
    // In Trash: blocked everywhere, email + mobile reserved, deleted
    // automatically at trashPurgeAt (30 days) unless restored first.
    trashedAt: { type: Date, default: null, index: true },
    trashPurgeAt: { type: Date, default: null, index: true },
    trashedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", default: null },
    trashReason: { type: String, trim: true, maxlength: 500, default: "" },
    // ❌ Deleted permanently: personal details wiped, shown as "Deleted user";
    // payments / appointments still point at this record.
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model("User", userSchema);