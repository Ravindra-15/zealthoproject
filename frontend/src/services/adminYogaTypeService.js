// ADMIN — Yoga types (YogaT20 video categories). Writes are super-admin only
// on the server; everyone with access can list.
import adminApi from "./adminService";

export const listYogaTypes = async (programId) => {
  const response = await adminApi.get("/admin/yoga-types", { params: { programId } });
  return response.data.data?.types || []; // [{ _id, key, label, isActive, displayOrder, videoCount }]
};

export const createYogaType = async (programId, { label, description }) => {
  const response = await adminApi.post("/admin/yoga-types", { programId, label, description });
  return response.data.data.type;
};

export const updateYogaType = async (programId, id, changes) => {
  const response = await adminApi.put(`/admin/yoga-types/${id}`, { programId, ...changes });
  return response.data.data.type;
};

export const deleteYogaType = async (programId, id) => {
  const response = await adminApi.delete(`/admin/yoga-types/${id}`, { params: { programId } });
  return response.data;
};
