/**
 * ============================================
 * ADMIN MODULE — Plan Comparison Table (super admin, Yoga T20 only)
 * ============================================
 * The "compare plans" table under Yoga T20's pricing:
 *  - pick a subscription, then tick / cross each point for it
 *  - add, rename, reorder and delete points (shared by every plan)
 *  - live preview of the table exactly as the website shows it
 * A new plan starts with every point ticked. Changes go live on Save;
 * two admins saving at once can't overwrite each other.
 *
 * Route: /admin/comparison-table   ·   Access: Super Admin only
 * ============================================
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { ArrowDown, ArrowUp, Check, X, Plus, Trash2, Loader2, RotateCcw, AlertTriangle, Info, Eye } from "lucide-react";

import AdminPageHeader from "../../../components/admin/common/AdminPageHeader";
import { useSelectedProgram } from "../../../context/SelectedProgramContext";
import { getComparisonTable, saveComparisonTable } from "../../../services/adminComparisonTableService";
import { confirmDialog } from "../../../utils/confirmDialog";
import { formatUtcDate } from "../../../utils/time";

const PROGRAM = "yogat20";
const card = "bg-white rounded-2xl border border-gray-100 shadow-[0_1px_3px_rgba(16,24,40,0.04)]";
const inputCls =
  "w-full rounded-lg border px-3 py-2 text-sm text-gray-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400";

const copyRows = (rows) => rows.map((r) => ({ key: r.key, label: r.label, crossed: [...(r.crossed || [])] }));
const cleanForSave = (rows) => rows.map((r) => ({ key: r.key, label: r.label.replace(/\s+/g, " ").trim(), crossed: r.crossed }));
const same = (a, b) => JSON.stringify(cleanForSave(a)) === JSON.stringify(cleanForSave(b));
const newKey = () => `r_${Math.random().toString(36).slice(2, 10)}`;
const move = (arr, i, d) => {
  const out = [...arr];
  [out[i], out[i + d]] = [out[i + d], out[i]];
  return out;
};

// first problem in the draft (the server checks again)
const validate = (rows, labelMax) => {
  if (!rows.length) return "Add at least one point to the table.";
  const seen = new Map();
  for (const [i, r] of rows.entries()) {
    const label = r.label.replace(/\s+/g, " ").trim();
    if (!label) return `Point ${i + 1} needs a name.`;
    if (label.length > labelMax) return `Point ${i + 1}: keep the name under ${labelMax} characters.`;
    const lower = label.toLowerCase();
    if (seen.has(lower)) return `“${label}” is in the table twice (points ${seen.get(lower)} and ${i + 1}).`;
    seen.set(lower, i + 1);
  }
  return "";
};

const IconBtn = ({ label, onClick, disabled, danger, children }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    aria-label={label}
    title={label}
    className={`p-1.5 rounded-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
      danger ? "text-gray-400 hover:text-rose-600 hover:bg-rose-50" : "text-gray-500 hover:bg-gray-100"
    }`}
  >
    {children}
  </button>
);

// the table as the website shows it
const Preview = ({ rows, plans }) => {
  const cols = plans.length ? plans : [{ _id: "x1", planName: "12 Months" }, { _id: "x2", planName: "3 Months" }];
  return (
    <div className="rounded-[20px] border-2 border-[#0F5A53]/15 bg-white overflow-hidden">
      <table className="w-full table-fixed">
        <colgroup>
          <col className={cols.length > 2 ? "w-[40%]" : "w-[52%]"} />
          {cols.map((c) => (
            <col key={c._id} />
          ))}
        </colgroup>
        <thead>
          <tr className="border-b-2 border-[#0F5A53]/20">
            <th className="text-left px-3 py-3 text-gray-500 font-semibold text-xs uppercase tracking-wide">Features</th>
            {cols.map((p, idx) => (
              <th
                key={p._id}
                className={`px-2 py-3 text-center font-bold text-sm leading-tight border-l-2 border-[#0F5A53]/15 break-words ${
                  idx === 0 ? "text-[#0F5A53] bg-[#EAF7F5]" : "text-gray-800"
                }`}
              >
                {p.planName}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-[#0F5A53]/10 last:border-b-0">
              <td className="px-3 py-2.5 text-gray-900 font-semibold text-[13px] leading-snug break-words">
                {r.label.trim() || <span className="text-gray-300 italic">Unnamed point</span>}
              </td>
              {cols.map((p, idx) => (
                <td key={p._id} className={`px-1 py-2.5 text-center border-l-2 border-[#0F5A53]/15 ${idx === 0 ? "bg-[#EAF7F5]" : ""}`}>
                  {r.crossed.includes(p._id) ? (
                    <X size={16} className="text-rose-500 mx-auto stroke-[3]" aria-label="Not included" />
                  ) : (
                    <Check size={16} className="text-teal-600 mx-auto stroke-[3]" aria-label="Included" />
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const ComparisonTableEditor = () => {
  const { selectedProgramId, selectProgram } = useSelectedProgram();
  const isYoga = selectedProgramId === PROGRAM;

  const [data, setData] = useState(null); // admin payload as on the server
  const [draft, setDraft] = useState(null); // rows being edited
  const [planId, setPlanId] = useState("");
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [previewAll, setPreviewAll] = useState(false);
  const reqRef = useRef(0);

  const dirty = !!(data && draft && !same(draft, data.table.rows));
  const labelMax = data?.limits?.labelMax || 80;
  const maxRows = data?.limits?.maxRows || 40;

  const load = useCallback(async () => {
    const req = ++reqRef.current;
    try {
      const d = await getComparisonTable(PROGRAM);
      if (req !== reqRef.current) return;
      setLoadError("");
      setConflict("");
      setData(d);
      setDraft(copyRows(d.table.rows));
      setPlanId((cur) => (d.plans.some((p) => p._id === cur) ? cur : d.websitePlanIds[0] || d.plans[0]?._id || ""));
    } catch (err) {
      if (req !== reqRef.current) return;
      setLoadError(err?.response?.data?.message || "Couldn't load the comparison table.");
    }
  }, []);

  // first load (Yoga T20 picked in the sidebar)
  useEffect(() => {
    if (!isYoga) return undefined;
    let alive = true;
    const req = ++reqRef.current;
    getComparisonTable(PROGRAM)
      .then((d) => {
        if (!alive || req !== reqRef.current) return;
        setData(d);
        setDraft(copyRows(d.table.rows));
        setPlanId(d.websitePlanIds[0] || d.plans[0]?._id || "");
      })
      .catch((err) => alive && setLoadError(err?.response?.data?.message || "Couldn't load the comparison table."));
    return () => {
      alive = false;
    };
  }, [isYoga]);

  useEffect(() => {
    if (!dirty) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const plan = data?.plans.find((p) => p._id === planId) || null;
  const websitePlans = useMemo(
    () => (data ? data.websitePlanIds.map((id) => data.plans.find((p) => p._id === id)).filter(Boolean) : []),
    [data]
  );
  const previewPlans = previewAll ? data?.plans || [] : websitePlans;

  // ---------- edits ----------
  const setRow = (key, patch) => setDraft((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const setIncluded = (key, included) =>
    setDraft((rows) =>
      rows.map((r) =>
        r.key !== key ? r : { ...r, crossed: included ? r.crossed.filter((id) => id !== planId) : [...new Set([...r.crossed, planId])] }
      )
    );
  const setAll = (included) =>
    setDraft((rows) =>
      rows.map((r) => ({ ...r, crossed: included ? r.crossed.filter((id) => id !== planId) : [...new Set([...r.crossed, planId])] }))
    );

  const addPoint = () => {
    const label = newLabel.replace(/\s+/g, " ").trim();
    if (!label) return toast.error("Type the point first.");
    if (label.length > labelMax) return toast.error(`Keep it under ${labelMax} characters.`);
    if (draft.length >= maxRows) return toast.error(`Up to ${maxRows} points.`);
    if (draft.some((r) => r.label.trim().toLowerCase() === label.toLowerCase())) return toast.error(`“${label}” is already in the table.`);
    // a new point starts ticked for every plan
    setDraft((rows) => [...rows, { key: newKey(), label, crossed: [] }]);
    setNewLabel("");
    return undefined;
  };

  const removePoint = async (r) => {
    const ok = await confirmDialog({
      title: "Delete this point?",
      message: `“${r.label.trim() || "This point"}” is removed from the table for every plan when you save.`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (ok) setDraft((rows) => rows.filter((x) => x.key !== r.key));
  };

  const resetOriginal = async () => {
    const ok = await confirmDialog({
      title: "Go back to the original table?",
      message: "The original 14 points come back, ticked for every plan. Nothing changes on the website until you click Save changes.",
      confirmLabel: "Reset",
      tone: "warning",
    });
    if (ok) setDraft(copyRows(data.defaults));
  };

  const discard = async () => {
    const ok = await confirmDialog({
      title: "Discard unsaved changes?",
      message: "Everything goes back to the last saved table.",
      confirmLabel: "Discard",
      tone: "danger",
    });
    if (ok) setDraft(copyRows(data.table.rows));
  };

  const save = async () => {
    const err = validate(draft, labelMax);
    if (err) return toast.error(err);
    setSaving(true);
    setConflict("");
    try {
      const d = await saveComparisonTable(PROGRAM, { rows: cleanForSave(draft), version: data.table.version });
      setData(d);
      setDraft(copyRows(d.table.rows));
      toast.success("Saved — the Yoga T20 website shows the new table within a minute.");
    } catch (e) {
      const msg = e?.response?.data?.message || "Couldn't save. Please try again.";
      if (e?.response?.status === 409) setConflict(msg);
      else toast.error(msg);
    } finally {
      setSaving(false);
    }
    return undefined;
  };

  // ---------- render ----------
  const header = (
    <AdminPageHeader title="Comparison Table" subtitle="The plan comparison table under Yoga T20 pricing — points with ✓ or ✗ for each subscription." />
  );

  if (!isYoga) {
    return (
      <div className="space-y-6">
        {header}
        <div className={`${card} p-8 text-center`}>
          <p className="text-sm text-gray-700 font-semibold">The comparison table is only for Yoga T20.</p>
          <p className="text-xs text-gray-500 mt-1">Switch to Yoga T20 to edit it.</p>
          <button
            type="button"
            onClick={() => selectProgram(PROGRAM)}
            className="mt-4 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700"
          >
            Switch to Yoga T20
          </button>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="space-y-6">
        {header}
        <div className={`${card} p-10 text-center`}>
          <p className="text-sm text-gray-600">{loadError}</p>
          <button type="button" onClick={load} className="mt-3 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700">
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!data || !draft) {
    return (
      <div className="space-y-6">
        {header}
        <div className="flex items-center justify-center py-20 text-gray-400">
          <Loader2 size={22} className="animate-spin" />
        </div>
      </div>
    );
  }

  const tickedCount = plan ? draft.filter((r) => !r.crossed.includes(plan._id)).length : 0;
  const labelCounts = draft.reduce((m, r) => {
    const k = r.label.replace(/\s+/g, " ").trim().toLowerCase();
    if (k) m.set(k, (m.get(k) || 0) + 1);
    return m;
  }, new Map());

  return (
    <div className={`space-y-6 ${dirty ? "pb-24" : ""}`}>
      {header}

      {/* status */}
      <div className={`${card} p-4 sm:p-5 flex flex-col md:flex-row md:items-center gap-3`}>
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <Info size={16} className="text-indigo-500 mt-0.5 shrink-0" />
          <p className="text-xs text-gray-500">
            {data.table.isOriginal
              ? "Showing the original table — never changed."
              : `Last saved${data.table.updatedByName ? ` by ${data.table.updatedByName}` : ""}${data.table.updatedAt ? ` on ${formatUtcDate(data.table.updatedAt)}` : ""}.`}{" "}
            {draft.length} point{draft.length === 1 ? "" : "s"}. A new plan starts with every point ticked.
          </p>
        </div>
        <button
          type="button"
          onClick={resetOriginal}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold border border-gray-200 text-gray-700 hover:bg-gray-50"
        >
          <RotateCcw size={14} /> Reset to original
        </button>
      </div>

      {conflict && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center gap-3">
          <AlertTriangle size={18} className="text-amber-600 shrink-0" />
          <p className="text-sm text-amber-900 flex-1">{conflict}</p>
          <button type="button" onClick={load} className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700">
            Reload latest
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,420px)] gap-6 items-start">
        {/* ---------- editor ---------- */}
        <div className={`${card} p-4 sm:p-5 space-y-4 min-w-0`}>
          {/* 1. subscription */}
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-2">1. Choose a subscription</p>
            {data.plans.length === 0 ? (
              <p className="text-sm text-gray-500 rounded-xl border border-dashed border-gray-200 px-3 py-4 text-center">
                Yoga T20 has no subscriptions yet. Add one in Subscription Price Configurator — you can still edit the points below.
              </p>
            ) : (
              <div role="tablist" aria-label="Subscription" className="flex flex-wrap gap-2">
                {data.plans.map((p) => {
                  const on = p._id === planId;
                  const onSite = data.websitePlanIds.includes(p._id);
                  return (
                    <button
                      key={p._id}
                      type="button"
                      role="tab"
                      aria-selected={on}
                      onClick={() => setPlanId(p._id)}
                      className={`text-left px-3.5 py-2 rounded-xl border text-sm transition-colors ${
                        on ? "bg-indigo-50 border-indigo-300 text-indigo-800" : "bg-white border-gray-200 text-gray-700 hover:bg-gray-50"
                      }`}
                    >
                      <span className="font-semibold">{p.planName}</span>
                      <span className="block text-[11px] mt-0.5">
                        {onSite ? (
                          <span className="text-emerald-700">On the website</span>
                        ) : !p.isActive ? (
                          <span className="text-gray-400">Inactive</span>
                        ) : (
                          <span className="text-gray-400">Not on the website</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 2. points */}
          <div>
            <div className="flex flex-wrap items-end justify-between gap-2 mb-2">
              <p className="text-xs font-bold uppercase tracking-wide text-gray-500">
                2. Points{plan ? ` for ${plan.planName}` : ""}
                {plan && <span className="normal-case font-semibold text-gray-400"> · {tickedCount} of {draft.length} ticked</span>}
              </p>
              {plan && (
                <div className="flex gap-2">
                  <button type="button" onClick={() => setAll(true)} className="text-xs font-semibold text-teal-700 hover:underline">
                    Tick all
                  </button>
                  <button type="button" onClick={() => setAll(false)} className="text-xs font-semibold text-rose-600 hover:underline">
                    Cross all
                  </button>
                </div>
              )}
            </div>
            {plan && !data.websitePlanIds.includes(plan._id) && (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 mb-2">
                {plan.planName} isn't shown on the website right now (the website shows the first {data.websitePlanIds.length || 2} active plans set to
                appear on the landing page). Its ticks are saved and appear if it's shown later.
              </p>
            )}

            <ul className="space-y-2">
              {draft.map((r, i) => {
                const included = plan ? !r.crossed.includes(plan._id) : true;
                const trimmed = r.label.replace(/\s+/g, " ").trim();
                const dup = trimmed && labelCounts.get(trimmed.toLowerCase()) > 1;
                return (
                  <li key={r.key} className="flex items-center gap-2 rounded-xl border border-gray-200 px-2 sm:px-3 py-2 bg-white">
                    <div className="flex flex-col -my-1 shrink-0">
                      <IconBtn label="Move up" onClick={() => setDraft((rows) => move(rows, i, -1))} disabled={i === 0}>
                        <ArrowUp size={13} />
                      </IconBtn>
                      <IconBtn label="Move down" onClick={() => setDraft((rows) => move(rows, i, 1))} disabled={i === draft.length - 1}>
                        <ArrowDown size={13} />
                      </IconBtn>
                    </div>
                    <div className="min-w-0 flex-1">
                      <input
                        aria-label={`Point ${i + 1} name`}
                        value={r.label}
                        maxLength={labelMax}
                        onChange={(e) => setRow(r.key, { label: e.target.value })}
                        className={`${inputCls} ${!trimmed || dup ? "border-rose-300" : "border-gray-200"}`}
                      />
                      {!trimmed && <p className="text-[11px] text-rose-600 mt-0.5">Needs a name</p>}
                      {dup && <p className="text-[11px] text-rose-600 mt-0.5">Already in the table</p>}
                    </div>
                    {plan && (
                      <div role="group" aria-label={`${trimmed || "Point"} for ${plan.planName}`} className="inline-flex p-0.5 rounded-lg bg-gray-100 shrink-0">
                        <button
                          type="button"
                          aria-pressed={included}
                          title="Included (✓)"
                          onClick={() => setIncluded(r.key, true)}
                          className={`p-1.5 rounded-md ${included ? "bg-white text-teal-600 shadow-sm" : "text-gray-400 hover:text-gray-600"}`}
                        >
                          <Check size={16} className="stroke-[3]" />
                          <span className="sr-only">Tick</span>
                        </button>
                        <button
                          type="button"
                          aria-pressed={!included}
                          title="Not included (✗)"
                          onClick={() => setIncluded(r.key, false)}
                          className={`p-1.5 rounded-md ${!included ? "bg-white text-rose-500 shadow-sm" : "text-gray-400 hover:text-gray-600"}`}
                        >
                          <X size={16} className="stroke-[3]" />
                          <span className="sr-only">Cross</span>
                        </button>
                      </div>
                    )}
                    <IconBtn label={`Delete ${trimmed || "point"}`} onClick={() => removePoint(r)} danger>
                      <Trash2 size={15} />
                    </IconBtn>
                  </li>
                );
              })}
            </ul>
            {draft.length === 0 && (
              <p className="text-sm text-gray-500 rounded-xl border border-dashed border-gray-200 px-3 py-4 text-center">No points yet — add one below.</p>
            )}

            {/* add */}
            <div className="mt-3 flex flex-col sm:flex-row gap-2">
              <input
                aria-label="New point"
                value={newLabel}
                maxLength={labelMax}
                placeholder="New point, e.g. Weekly live Q&A"
                onChange={(e) => setNewLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addPoint();
                  }
                }}
                className={`${inputCls} border-gray-200`}
              />
              <button
                type="button"
                onClick={addPoint}
                disabled={draft.length >= maxRows}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-40 shrink-0"
              >
                <Plus size={15} /> Add point
              </button>
            </div>
            <p className="text-[11px] text-gray-400 mt-1">
              New points are ticked for every plan — choose a subscription above to cross it where it doesn't apply. Up to {maxRows} points.
            </p>
          </div>
        </div>

        {/* ---------- preview ---------- */}
        <div className="xl:sticky xl:top-6 space-y-3 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold text-gray-900 inline-flex items-center gap-1.5">
              <Eye size={15} className="text-indigo-500" /> Preview
            </p>
            {data.plans.length > websitePlans.length && (
              <label className="inline-flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
                <input type="checkbox" checked={previewAll} onChange={(e) => setPreviewAll(e.target.checked)} className="h-3.5 w-3.5 accent-indigo-600" />
                Show every plan
              </label>
            )}
          </div>
          <p className="text-[11px] text-gray-500 -mt-1">
            {previewAll ? "Every subscription (the website shows only the plans marked “On the website”)." : "As visitors see it on the Yoga T20 website."}
          </p>
          <Preview rows={draft} plans={previewPlans} />
        </div>
      </div>

      {/* save bar */}
      {dirty && (
        <div className="fixed bottom-0 inset-x-0 lg:left-[260px] z-[60] bg-white/95 backdrop-blur border-t border-gray-200 px-4 sm:px-6 py-3 flex flex-col sm:flex-row sm:items-center gap-2 shadow-[0_-4px_16px_rgba(16,24,40,0.06)]">
          <p className="text-sm text-gray-700 sm:flex-1">
            <span className="font-semibold">Unsaved changes</span>
            <span className="text-gray-500"> — the website still shows the old table until you save.</span>
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={discard}
              disabled={saving}
              className="flex-1 sm:flex-none px-4 py-2 rounded-lg text-sm font-semibold border border-gray-200 text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-5 py-2 rounded-lg text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60"
            >
              {saving && <Loader2 size={14} className="animate-spin" />}
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default ComparisonTableEditor;
