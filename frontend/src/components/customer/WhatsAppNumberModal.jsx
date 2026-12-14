// "Get updates on WhatsApp" — asked at booking and plan purchase while the
// customer has no WhatsApp number saved (see useProfileGate → askForWhatsApp).
// Saving stores it on the profile (whatsappNumber). Skip never blocks the
// booking or payment — WhatsApp updates then go to their phone number, which
// for most people is the same number.
import { useState } from "react";
import { MessageCircle, X, Loader2 } from "lucide-react";
import toast from "react-hot-toast";
import CountryCodeSelect from "../common/CountryCodeSelect";
import { COUNTRIES, DEFAULT_COUNTRY } from "../../data/countries";
import { validatePhone } from "../../utils/validators";
import { updateMyProfile } from "../../services/customerProfileService";

// "919876543210" (dial code + number, digits only) → { country, number }
const parseStoredPhone = (raw) => {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return { country: DEFAULT_COUNTRY, number: "" };
  const byDialCodeLengthDesc = [...COUNTRIES].sort((a, b) => b.dialCode.length - a.dialCode.length);
  for (const c of byDialCodeLengthDesc) {
    if (digits.startsWith(c.dialCode)) {
      const rest = digits.slice(c.dialCode.length);
      if (rest.length >= c.min && rest.length <= c.max) return { country: c, number: rest };
    }
  }
  return { country: DEFAULT_COUNTRY, number: digits.slice(0, DEFAULT_COUNTRY.max) };
};

// the customer's own phone — profile mobile first, then the signup phone
const ownPhoneOf = (user) => {
  if (user?.whatsapp) return parseStoredPhone(user.whatsapp);
  if (user?.phone) {
    const dial = String(user.countryCode || "+91").replace(/\D/g, "");
    return parseStoredPhone(`${dial}${user.phone}`);
  }
  return { country: DEFAULT_COUNTRY, number: "" };
};

// "Phone number must be…" → "WhatsApp number must be…"
const waError = (number, country) => {
  const err = validatePhone(number, country);
  return err ? err.replace(/^Phone number/, "WhatsApp number") : null;
};

/**
 * @param {Object}   props.user    fresh profile (needs phone / countryCode / whatsapp)
 * @param {Function} props.onDone  called with the updated user after saving, or
 *                                 with null when skipped / closed
 */
export default function WhatsAppNumberModal({ user, onDone }) {
  const own = ownPhoneOf(user);
  const [country, setCountry] = useState(own.country);
  const [number, setNumber] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async (c, n) => {
    if (saving) return;
    const err = waError(n, c);
    if (err) {
      toast.error(err);
      return;
    }
    setSaving(true);
    try {
      const updated = await updateMyProfile({ whatsappNumber: `${c.dialCode}${n}` });
      toast.success("WhatsApp number saved");
      onDone?.(updated || null);
    } catch (e) {
      toast.error(e?.response?.data?.message || "Couldn't save your WhatsApp number");
      setSaving(false);
    }
  };

  const skip = () => {
    if (!saving) onDone?.(null);
  };

  return (
    <div className="fixed inset-0 z-[120] bg-black/50 flex items-center justify-center px-4" onClick={skip}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="whatsapp-number-title"
        className="relative bg-white rounded-3xl w-full max-w-sm p-6 sm:p-7 text-center shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={skip}
          aria-label="Close"
          className="absolute top-5 right-5 text-gray-400 hover:text-gray-600"
        >
          <X size={20} />
        </button>

        <div className="w-14 h-14 rounded-full bg-orange-50 text-orange-500 flex items-center justify-center mx-auto mb-4">
          <MessageCircle size={26} />
        </div>

        <h2 id="whatsapp-number-title" className="text-xl font-bold text-gray-900 mb-2">
          Get updates on WhatsApp
        </h2>
        <p className="text-sm text-gray-600 leading-relaxed mb-5">
          Add your WhatsApp number to get your meeting links and booking &amp; plan updates on WhatsApp.
        </p>

        {own.number && (
          <>
            <button
              type="button"
              onClick={() => save(own.country, own.number)}
              disabled={saving}
              className="w-full py-3 rounded-full text-sm font-semibold text-white bg-orange-500 hover:bg-orange-600 transition-colors disabled:opacity-60"
            >
              Use my phone number (+{own.country.dialCode} {own.number})
            </button>
            <div className="flex items-center gap-3 my-4 text-[11px] text-gray-400">
              <span className="flex-1 h-px bg-gray-200" />
              or add a different number
              <span className="flex-1 h-px bg-gray-200" />
            </div>
          </>
        )}

        <form
          className="text-left"
          onSubmit={(e) => {
            e.preventDefault();
            save(country, number);
          }}
        >
          <label htmlFor="whatsapp-number-input" className="block text-xs font-medium text-gray-600 mb-1">
            WhatsApp Number
          </label>
          <div className="flex w-full gap-2">
            <CountryCodeSelect
              value={country}
              onChange={(c) => {
                setCountry(c);
                setNumber((prev) => prev.slice(0, c.max));
              }}
            />
            <input
              id="whatsapp-number-input"
              type="tel"
              inputMode="numeric"
              autoComplete="tel"
              value={number}
              onChange={(e) => setNumber(e.target.value.replace(/\D/g, "").slice(0, country.max))}
              disabled={saving}
              placeholder="WhatsApp number"
              className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-orange-400"
            />
          </div>
          <button
            type="submit"
            disabled={saving || !number}
            className={`w-full mt-3 py-3 rounded-full text-sm font-semibold transition-colors disabled:opacity-60 inline-flex items-center justify-center gap-2 ${
              own.number ? "text-orange-600 border border-orange-200 hover:bg-orange-50" : "text-white bg-orange-500 hover:bg-orange-600"
            }`}
          >
            {saving && <Loader2 size={16} className="animate-spin" />}
            Save &amp; Continue
          </button>
        </form>

        <button
          type="button"
          onClick={skip}
          disabled={saving}
          className="w-full mt-2 py-2.5 rounded-full text-sm font-medium text-gray-500 hover:text-gray-700 transition-colors"
        >
          Skip for now
        </button>
        <p className="text-[11px] text-gray-400 leading-relaxed">
          If you skip, WhatsApp updates go to your phone number. You can change this anytime in My Profile.
        </p>
      </div>
    </div>
  );
}
