// Zealtho - Notification Model
// Stores per-user notifications (appointment, payment, program, general)
// Used by customer + doctor notification systems

const mongoose = require("mongoose");

const dispatchCustomerWhatsApp = (notification) => {
  if (!notification || notification.userType !== "customer") return;
  if (notification.metadata?.whatsappAlreadySent || notification.type === "meeting_link") return;

  setImmediate(async () => {
    try {
      const User = require("./User");
      const { sendCustomerWhatsAppNotification } = require("../services/customerNotification.service");
      const user = await User.findById(notification.userId)
        .select("fullName nickName whatsappNumber whatsapp phone countryCode isActive trashedAt deletedAt")
        .lean();
      if (!user || user.isActive === false || user.trashedAt || user.deletedAt) return;

      const title = String(notification.title || "Zealtho update").trim();
      const body = String(notification.body || "").trim();
      const rawLink = String(notification.metadata?.link || "").trim();
      const appBaseUrl = process.env.CLIENT_URL || process.env.FRONTEND_URL || "";
      const detailsLink = rawLink
        ? (/^https?:\/\//i.test(rawLink) ? rawLink : appBaseUrl ? new URL(rawLink, appBaseUrl).toString() : "")
        : "";
      const result = await sendCustomerWhatsAppNotification({
        user,
        event: `notification_${notification.type || "general"}`,
        title,
        body: [body, detailsLink ? `View details: ${detailsLink}` : ""].filter(Boolean).join("\n\n"),
      });
      if (result.status === "failed") {
        console.error(`[NOTIFICATION WHATSAPP ERROR] ${notification._id}:`, result.error);
      }
    } catch (err) {
      console.error(`[NOTIFICATION WHATSAPP ERROR] ${notification?._id}:`, err.message);
    }
  });
};

const notificationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },

    userType: {
      type: String,
      enum: ["customer", "doctor"],
      default: "customer",
      index: true,
    },

    type: {
      type: String,
      enum: [
        "appointment_confirmed",
        "appointment_cancelled",
        "appointment_rescheduled",
        "appointment_reminder",
        "meeting_link", // meeting link sent to patient + doctor (meetingLink.service)
        "payment_success",
        "payment_failed",
        "payment_refunded",
        "program_update",
        "plan_expiring",
        "birthday",
        "support_reply",
        "support_resolved",
        "support_reminder",
        "habit_reminder", // 8 PM "log today's habits" (habitNotification.service)
        "habit_update", // admin added / switched on / edited a habit
        "general",
      ],
      required: true,
    },

    title: {
      type: String,
      required: true,
      trim: true,
    },

    body: {
      type: String,
      required: true,
      trim: true,
    },

    read: {
      type: Boolean,
      default: false,
      index: true,
    },

    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },

  { timestamps: true }
);

// Every newly created customer in-app notification also gets a WhatsApp
// delivery attempt. Meeting links have a dedicated sender with the actual
// join URL, so they are excluded here to avoid duplicate messages.
notificationSchema.post("save", (notification) => dispatchCustomerWhatsApp(notification));
notificationSchema.post("insertMany", (notifications) => {
  for (const notification of notifications || []) dispatchCustomerWhatsApp(notification);
});

notificationSchema.index({
  userId: 1,
  userType: 1,
  createdAt: -1,
});

module.exports = mongoose.model("Notification", notificationSchema);
