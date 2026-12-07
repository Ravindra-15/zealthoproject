/**
 * ADMIN MODULE — Plan comparison table API (super admin, Yoga T20)
 * Used by: Configuration → Comparison Table (ComparisonTableEditor)
 */

import adminApi from "./adminService";

// → { table: { rows, version, isOriginal, updatedAt, updatedByName }, plans, websitePlanIds, defaults, limits }
export const getComparisonTable = async (programId) => {
  const response = await adminApi.get(`/admin/comparison-table/${programId}`);
  return response.data.data;
};

// rows: [{ key, label, crossed: [planId] }], version: the one loaded (409 if stale)
export const saveComparisonTable = async (programId, { rows, version }) => {
  const response = await adminApi.put(`/admin/comparison-table/${programId}`, { rows, version });
  return response.data.data;
};
