/**
 * ADMIN — Free trial settings (YogaT20)
 * Switch trials on/off, trial length (days), and the gap before the same
 * user can take another trial (months, counted from the start of their
 * last trial). Only the super admin can change them; others see them.
 * Running trials always keep their own dates.
 */
import { useEffect, useState } from "react";
import { Settings2, Loader2 } from "lucide-react";
import toast from "react-hot-toast";
import { fetchTrialSettings, saveTrialSettings } from "../../../services/adminFreeTrialService";

export default function TrialSettingsCard({ canEdit, onLoaded }) {
  const [saved, setSaved] = useState(null);
  const [form, setForm] = useState({ enabled: true, durationDays: "14", cooldownMonths: "6" });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchTrialSettings()
      .then((s) => {
        if (!alive) return;
        setSaved(s);
        setForm({ enabled: !!s.enabled, durationDays: String(s.durationDays), cooldownMonths: String(s.cooldownMonths) });
        onLoaded?.(s);
      })
      .catch((err) => alive && toast.error(err?.response?.data?.message || "Failed to load trial settings"));
    return () => {
      alive = false;
    };
  }, [onLoaded]);

  const days = Number(form.durationDays);
  const months = Number(form.cooldownMonths);
  const daysOk = Number.isInteger(days) && days >= 1 && days <= 90;
  const monthsOk = Number.isInteger(months) && months >= 0 && months <= 36;
  const dirty =
    !!saved && (form.enabled !== !!saved.enabled || days !== saved.durationDays || months !== saved.cooldownMonths);

  const save = async () => {
    if (!daysOk) return toast.error("Trial length must be 1–90 days");
    if (!monthsOk) return toast.error("Free trial periodicity must be 0–36 months");
    setSaving(true);
    try {
      const s = await saveTrialSettings({ enabled: form.enabled, durationDays: days, cooldownMonths: months });
      setSaved(s);
      onLoaded?.(s);
      toast.success("Trial settings saved");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to save trial settings");
    } finally {
      setSaving(false);
    }
  };

  const inputCls =
    "w-24 px-3 py-2 bg-white border border-gray-200 rounded-xl text-sm text-gray-900 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 disabled:bg-gray-50 disabled:text-gray-500";

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-[0_1px_3px_rgba(16,24,40,0.04)] p-5 sm:p-6">
      <div className="flex items-center gap-2 mb-1">
        <Settings2 size={16} className="text-indigo-600" />
        <p className="font-bold text-gray-900 text-sm">Free Trial Settings</p>
      </div>
      <p className="text-xs text-gray-500 mb-4">
        Changes apply to new trials — trials already running keep their own dates.
        {!canEdit && " Only the super admin can change these."}
      </p>

      {!saved ? (
        <Loader2 size={18} className="animate-spin text-indigo-500" />
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-end gap-4 sm:gap-6 flex-wrap">
          <label className="flex items-center gap-3 cursor-pointer">
            <button
              type="button"
              role="switch"
              aria-checked={form.enabled}
              disabled={!canEdit || saving}
              onClick={() => setForm((f) => ({ ...f, enabled: !f.enabled }))}
              className={`relative w-11 h-6 rounded-full transition-colors disabled:opacity-60 ${form.enabled ? "bg-emerald-500" : "bg-gray-300"}`}
            >
              <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${form.enabled ? "translate-x-5" : ""}`} />
            </button>
            <span className="text-sm font-medium text-gray-700">{form.enabled ? "Free trials on" : "Free trials off"}</span>
          </label>

          <div>
            <label htmlFor="trial-days" className="text-xs font-semibold text-gray-600 mb-1.5 block">Trial length (days)</label>
            <input
              id="trial-days"
              type="number"
              min={1}
              max={90}
              value={form.durationDays}
              disabled={!canEdit || saving}
              onChange={(e) => setForm((f) => ({ ...f, durationDays: e.target.value }))}
              className={`${inputCls} ${daysOk ? "" : "border-red-300"}`}
            />
          </div>

          <div>
            <label htmlFor="trial-gap" className="text-xs font-semibold text-gray-600 mb-1.5 block">Free trial periodicity (months)</label>
            <input
              id="trial-gap"
              type="number"
              min={0}
              max={36}
              value={form.cooldownMonths}
              disabled={!canEdit || saving}
              onChange={(e) => setForm((f) => ({ ...f, cooldownMonths: e.target.value }))}
              className={`${inputCls} ${monthsOk ? "" : "border-red-300"}`}
            />
          </div>

          {canEdit && (
            <button
              type="button"
              onClick={save}
              disabled={!dirty || saving}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold disabled:opacity-50"
            >
              {saving && <Loader2 size={15} className="animate-spin" />}
              Save
            </button>
          )}
        </div>
      )}
    </div>
  );
}
