/**
 * Which number a WhatsApp message goes to.
 *
 * Customer, in order:
 *   1. `whatsappNumber` — the WhatsApp number they gave us (popup at booking /
 *      plan purchase, or My Profile)
 *   2. `whatsapp`       — their profile mobile number (historic field name)
 *   3. `countryCode` + `phone` — the number they signed up with
 * Most users (India especially) use the same number for calls and WhatsApp,
 * so falling back to the phone still reaches nearly everyone.
 *
 * Doctor: `whatsapp` (set by the admin) → `phone`.
 *
 * Returns a string for whatsapp.service's normalizer, or null.
 */

const digitsOf = (v) => String(v || "").replace(/\D/g, "");

const customerWhatsAppTo = (user) => {
  if (!user) return null;
  const wa = digitsOf(user.whatsappNumber);
  if (wa.length >= 8) return `+${wa}`; // always stored with its dial code
  const mobile = digitsOf(user.whatsapp);
  if (mobile.length >= 7) return mobile; // legacy rows may lack a dial code — sent as-is
  if (user.phone) return `${user.countryCode || "+91"}${user.phone}`;
  return null;
};

const doctorWhatsAppTo = (doctor) => (doctor && (doctor.whatsapp || doctor.phone)) || null;

// fields a query must select for customerWhatsAppTo
const CUSTOMER_WHATSAPP_FIELDS = "whatsappNumber whatsapp phone countryCode";

module.exports = { customerWhatsAppTo, doctorWhatsAppTo, CUSTOMER_WHATSAPP_FIELDS };
