/**
 * ComparisonTable — the "compare plans" table under a program's pricing
 * (Yoga T20 for now), edited by the super admin.
 *
 * One document per program. Each row is a point ("Online Yoga", …) and the
 * plans it does NOT include (crossed). A plan not listed gets a tick, so a
 * new plan starts with every point ticked. No document = the original list
 * (services/comparisonTable.service.js). `version` guards against two admins
 * saving over each other.
 */

const mongoose = require("mongoose");

const rowSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, trim: true, maxlength: 40 },
    label: { type: String, required: true, trim: true, maxlength: 80 },
    crossed: { type: [String], default: [] }, // ProgramPlan ids shown with ✗
  },
  { _id: false }
);

const comparisonTableSchema = new mongoose.Schema(
  {
    programId: { type: String, enum: ["yogat20"], required: true, unique: true },
    rows: { type: [rowSchema], default: [] },
    version: { type: Number, default: 1 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", default: null },
    updatedByName: { type: String, default: "" },
  },
  { timestamps: true, versionKey: false }
);

module.exports = mongoose.model("ComparisonTable", comparisonTableSchema);
