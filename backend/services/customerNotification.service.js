/**
 * ============================================================
 * CUSTOMER — Account status notifications (email + WhatsApp)
 * ============================================================
 * Called by the admin User Directory whenever a super admin activates or
 * deactivates a customer account. Mirrors adminNotification.service.js
 * (same pattern, used there for portal admins).
 *
 * Sends an EMAIL (branded template) and triggers a WHATSAPP message (mock
 * until a provider is integrated — see whatsapp.service.js), then returns
 * what happened: { email: { status, to }, whatsapp: { status } }
 * status: "sent" | "failed" | "skipped"   (whatsapp also: "mock")
 *
 * NEVER throws — a mail/WhatsApp problem must not undo or fail the
 * activate/deactivate action itself.
 * ============================================================
 */

const {
  sendAccountDeactivatedEmail,
  sendAccountReactivatedEmail,
  sendEmailChangedByAdmin,
} = require("./email.service");
const { sendWhatsApp } = require("./whatsapp.service");
const { customerWhatsAppTo } = require("../utils/whatsappRecipient");

const sendCustomerWhatsAppNotification = async ({ user, event, title, body }) => {
  const to = customerWhatsAppTo(user);
  if (!to) return { status: "skipped", reason: "missing_phone" };

  const first = String(user.fullName || user.nickName || "there").trim().split(/\s+/)[0];
  const message = [`Hi ${first}, ${title || "Zealtho update"}`, body, "Open Zealtho to view the details."]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 4000);
  return sendWhatsApp({ to, event, body: message });
};

const EMAIL_TIMEOUT_MS = 10000;

const deliverEmail = async ({ to, isActive, recipientName, reasonLabel, description }) => {
  if (!to) return { status: "skipped", to: null };

  const send = isActive ? sendAccountReactivatedEmail : sendAccountDeactivatedEmail;

  try {
    await Promise.race([
      send({ to, recipientName, reasonLabel, description }),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Email timed out")), EMAIL_TIMEOUT_MS)
      ),
    ]);
    return { status: "sent", to };
  } catch (err) {
    console.error("[USER NOTIFY EMAIL ERROR]:", err.message);
    return { status: "failed", to, error: err.message };
  }
};

// `reasonLabel`/`description` only apply when deactivating — the reason the
// admin picked (and, if a description was written, that too) is included in
// both the email and the WhatsApp message.
const notifyUserStatusChanged = async ({ user, isActive, reasonLabel, description }) => {
  const first = (user.fullName || "there").split(" ")[0];
  // 📱 WhatsApp number → profile mobile → phone with its dial code
  const phone = customerWhatsAppTo(user);

  const deactivationDetail = [reasonLabel, description].filter(Boolean).join(" — ");

  const [email, whatsapp] = await Promise.all([
    deliverEmail({
      to: user.email,
      isActive,
      recipientName: user.fullName,
      reasonLabel,
      description,
    }),
    sendWhatsApp({
      to: phone,
      event: isActive ? "user_activated" : "user_deactivated",
      body: isActive
        ? `Hi ${first}, your Zealtho account has been reactivated. You can sign in again as usual.`
        : `Hi ${first}, your Zealtho account has been deactivated for: ${deactivationDetail || "a violation of our Terms & Conditions"}. Contact admin for support and help.`,
    }),
  ]);

  const result = { email, whatsapp };
  console.log(
    `[USER NOTIFY] ${isActive ? "activated" : "deactivated"} → ${user.email} | email:${email.status} whatsapp:${whatsapp.status}`
  );
  return result;
};

// ============================================
// 📧 LOGIN EMAIL CHANGED BY A SUPER ADMIN
// ============================================
// Both addresses get the same notice: the new one so the user knows which email
// to sign in with, the old one in case they never asked for this. NEVER throws.
const notifyUserEmailChanged = async ({ user, previousEmail, changedAt = new Date() }) => {
  const deliver = async (to) => {
    try {
      await Promise.race([
        sendEmailChangedByAdmin({
          to,
          recipientName: user.fullName,
          previousEmail,
          currentEmail: user.email,
          signsInWithGoogle: user.provider === "google",
          changedAt,
          timeZone: user.timezone,
        }),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Email timed out")), EMAIL_TIMEOUT_MS)
        ),
      ]);
      return { status: "sent", to };
    } catch (err) {
      console.error("[USER NOTIFY EMAIL ERROR]:", err.message);
      return { status: "failed", to, error: err.message };
    }
  };

  const [current, previous] = await Promise.all([deliver(user.email), deliver(previousEmail)]);
  const whatsapp = await sendCustomerWhatsAppNotification({
    user,
    event: "user_email_changed",
    title: "Your sign-in email was changed",
    body: "If you did not request this change, contact Zealtho support.",
  });
  console.log(
    `[USER NOTIFY] email changed ${previousEmail} → ${user.email} | current:${current.status} previous:${previous.status}`
  );
  return { currentEmail: current, previousEmail: previous, whatsapp };
};

module.exports = { notifyUserStatusChanged, notifyUserEmailChanged, sendCustomerWhatsAppNotification };
