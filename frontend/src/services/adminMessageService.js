/**
 * ADMIN MODULE — Broadcast Message API Service
 */

import adminApi from "./adminService";

// 🎯 recipient groups for customer messages (must match backend/utils/broadcastSegments.js)
export const MESSAGE_SEGMENTS = [
  { id: "all", label: "All users", hint: "Everyone who ever had a plan or free trial" },
  { id: "plan_active", label: "Plan purchased", hint: "Members with a paid plan running now" },
  { id: "trial_active", label: "On free trial", hint: "Users on a free trial right now" },
  { id: "trial_not_purchased", label: "Trial ended, no plan", hint: "Took a free trial but never bought a plan" },
  { id: "plan_expired", label: "Plan expired", hint: "Bought a plan before; it ended and wasn't renewed" },
];
export const segmentLabel = (id) => MESSAGE_SEGMENTS.find((s) => s.id === id)?.label || "All users";

export const sendMessage = async ({ title, body, image, audienceType, programId, segment = "all", channels = ["email"] }) => {
  const formData = new FormData();
  formData.append("title", title);
  formData.append("body", body);
  formData.append("audienceType", audienceType);
  formData.append("channels", JSON.stringify(channels));
  if (audienceType === "customers") {
    formData.append("programId", programId);
    formData.append("segment", segment);
  }
  if (image instanceof File) formData.append("image", image);

  const response = await adminApi.post("/admin/messages", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return response.data; // { success, message, data: { message, recipientCount } }
};

export const fetchRecipientCount = async ({ audienceType, programId, segment = "all" }) => {
  const response = await adminApi.get("/admin/messages/recipient-count", {
    params: audienceType === "customers" ? { audienceType, programId, segment } : { audienceType },
  });
  // { email, whatsapp, whatsappLive } — older servers only send `count` (= email)
  const d = response.data.data || {};
  return {
    email: Number.isFinite(d.email) ? d.email : Number(d.count) || 0,
    whatsapp: Number.isFinite(d.whatsapp) ? d.whatsapp : 0,
    whatsappLive: !!d.whatsappLive,
  };
};

export const fetchMessages = async ({ page = 1, limit = 20 } = {}) => {
  const response = await adminApi.get("/admin/messages", { params: { page, limit } });
  return response.data.data; // { messages, pagination }
};

// 🖼️ Backend returns paths like "/uploads/messages/foo.jpg"
export const buildMessageImageUrl = (imagePath) => {
  if (!imagePath) return null;
  if (imagePath.startsWith("http")) return imagePath;
  const base = import.meta.env.VITE_API_BASE_URL?.replace("/api", "") || "http://localhost:5000";
  return `${base}${imagePath}`;
};
