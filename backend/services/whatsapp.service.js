/**
 * ============================================================
 * WHATSAPP SERVICE — provider-agnostic sender (mock or Meta Cloud API)
 * ============================================================
 * Everything that wants to send a WhatsApp message calls
 * `sendWhatsApp({ to, event, body })`. The default provider is "mock";
 * Meta Cloud API can be enabled with server-side environment settings.
 *
 * Meta test mode requires a verified recipient allowlist so app workflows
 * cannot message arbitrary customer numbers while using Meta's test number.
 *
 * Rules:
 *   - never throws — a WhatsApp problem must never break an API call
 *   - never put passwords / secrets in `body`
 * ============================================================
 */

const provider = () => (process.env.WHATSAPP_PROVIDER || "mock").toLowerCase();
const isMetaConfigured = () => Boolean(
  process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_ACCESS_TOKEN
);

// "+91 98765-43210" → "+919876543210". Returns null when it isn't a plausible number.
const normalizePhone = (phone) => {
  if (!phone || typeof phone !== "string") return null;
  const cleaned = phone.replace(/[^\d+]/g, "");
  const digits = cleaned.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return `${cleaned.startsWith("+") ? "+" : ""}${digits}`;
};

// 🔌 The single place a real provider plugs in
const dispatch = async ({ to, event, body }) => {
  switch (provider()) {
    case "mock":
      console.log(`[WHATSAPP:MOCK] → ${to} | ${event} | ${body}`);
      return { status: "mock" };

    case "meta":
      return sendViaMeta({ to, body });

    // case "twilio":  return sendViaTwilio({ to, body });
    // case "gupshup": return sendViaGupshup({ to, body });

    default:
      throw new Error(`WhatsApp provider "${provider()}" is not integrated yet`);
  }
};

const sendViaMeta = async ({ to, body }) => {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  if (!phoneNumberId || !accessToken) {
    throw new Error("Meta WhatsApp is missing its server-side phone ID or access token");
  }

  if ((process.env.WHATSAPP_MODE || "test").toLowerCase() === "test") {
    const allowedRecipients = (process.env.WHATSAPP_TEST_RECIPIENTS || "")
      .split(",")
      .map((number) => normalizePhone(number)?.replace(/\D/g, ""))
      .filter(Boolean);
    if (!allowedRecipients.length || !allowedRecipients.includes(to.replace(/\D/g, ""))) {
      throw new Error("Recipient is not in WHATSAPP_TEST_RECIPIENTS");
    }
  }

  const version = process.env.WHATSAPP_GRAPH_API_VERSION || "v25.0";
  const response = await fetch(`https://graph.facebook.com/${version}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: to.replace(/\D/g, ""),
      type: "text",
      text: { preview_url: false, body },
    }),
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = result?.error?.message || `Meta Graph API returned HTTP ${response.status}`;
    throw new Error(detail);
  }
  return { status: "sent", messageId: result?.messages?.[0]?.id };
};

/**
 * @param {Object} p
 * @param {string} p.to     recipient phone (any common format)
 * @param {string} p.event  short event name, e.g. "portal_admin_created"
 * @param {string} p.body   message text (no secrets!)
 * @returns {Promise<{ status: "sent"|"mock"|"skipped"|"failed", to?, error? }>}
 */
const sendWhatsApp = async ({ to, event, body }) => {
  try {
    const phone = normalizePhone(to);
    if (!phone) return { status: "skipped", reason: "invalid_or_missing_phone" };

    const result = await dispatch({ to: phone, event, body });
    return { status: result.status === "mock" ? "mock" : "sent", to: phone };
  } catch (err) {
    console.error("[WHATSAPP ERROR]:", err.message);
    return { status: "failed", error: err.message };
  }
};

// Test credentials are deliberately not reported as a live production sender.
const isWhatsAppLive = () => (
  provider() === "meta" &&
  isMetaConfigured() &&
  (process.env.WHATSAPP_MODE || "test").toLowerCase() !== "test"
);

module.exports = { sendWhatsApp, normalizePhone, isWhatsAppLive };
