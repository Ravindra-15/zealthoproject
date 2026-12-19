/**
 * ADMIN — Manage Yoga Types (YogaT20, super admin)
 * Add, rename, hide / show, reorder and delete the yoga types users see on
 * their dashboard. The server enforces the rules too: at least one type
 * stays visible, and a type can only be deleted once it has no videos
 * (hide it instead to take it away from users straight away).
 */
import { useState } from "react";
import { X, Plus, Eye, EyeOff, Trash2, Pencil, Check, ChevronUp, ChevronDown, Loader2 } from "lucide-react";
import toast from "react-hot-toast";
import { createYogaType, updateYogaType, deleteYogaType } from "../../../../services/adminYogaTypeService";
import { confirmDialog } from "../../../../utils/confirmDialog";

const errMsg = (err, fallback) => err?.response?.data?.message || fallback;

export default function YogaTypeManager({ programId, types, onClose, onChanged }) {
  const [newLabel, setNewLabel] = useState("");
  const [busyId, setBusyId] = useState(null); // row being saved ("new" for add)
  const [editId, setEditId] = useState(null);
  const [editLabel, setEditLabel] = useState("");

  const run = async (id, fn, okMsg) => {
    setBusyId(id);
    try {
      await fn();
      if (okMsg) toast.success(okMsg);
      await onChanged();
      return true;
    } catch (err) {
      toast.error(errMsg(err, "Something went wrong"));
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const add = async (e) => {
    e.preventDefault();
    const label = newLabel.trim();
    if (label.length < 2) return toast.error("Name must be at least 2 characters");
    if (await run("new", () => createYogaType(programId, { label }), "Yoga type added")) setNewLabel("");
  };

  const saveLabel = async (t) => {
    const label = editLabel.trim();
    if (label === t.label) return setEditId(null);
    if (label.length < 2) return toast.error("Name must be at least 2 characters");
    if (await run(t._id, () => updateYogaType(programId, t._id, { label }), "Name saved")) setEditId(null);
  };

  // ↕️ swap display order with the neighbour
  const move = (idx, dir) => {
    const a = types[idx];
    const b = types[idx + dir];
    if (!a || !b) return;
    const orderA = a.displayOrder === b.displayOrder ? idx + 1 : a.displayOrder;
    const orderB = a.displayOrder === b.displayOrder ? idx + 1 + dir : b.displayOrder;
    run(a._id, async () => {
      await updateYogaType(programId, a._id, { displayOrder: orderB });
      await updateYogaType(programId, b._id, { displayOrder: orderA });
    });
  };

  const remove = async (t) => {
    const ok = await confirmDialog({
      title: `Delete "${t.label}"?`,
      message: "Users won't see this yoga type any more. This can't be undone.",
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (ok) run(t._id, () => deleteYogaType(programId, t._id), "Yoga type deleted");
  };

  const visibleCount = types.filter((t) => t.isActive).length;

  return (
    <div className="fixed inset-0 z-[120] bg-black/50 flex items-center justify-center p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="yoga-types-title"
        className="relative bg-white rounded-2xl w-full max-w-lg p-5 sm:p-6 shadow-2xl max-h-full overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" onClick={onClose} aria-label="Close" className="absolute top-4 right-4 text-gray-400 hover:text-gray-600">
          <X size={20} />
        </button>
        <h2 id="yoga-types-title" className="text-lg font-bold text-gray-900">Manage Yoga Types</h2>
        <p className="text-xs text-gray-500 mt-1 mb-4">
          These are the practice cards YogaT20 users see. Hidden types disappear from users right away; a type can be
          deleted once it has no videos.
        </p>

        <ul className="space-y-2 mb-5">
          {types.map((t, idx) => {
            const busy = busyId === t._id;
            const editing = editId === t._id;
            return (
              <li key={t._id} className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 ${t.isActive ? "border-gray-200" : "border-dashed border-gray-300 bg-gray-50"}`}>
                <div className="flex flex-col shrink-0">
                  <button type="button" disabled={idx === 0 || !!busyId} onClick={() => move(idx, -1)} aria-label="Move up" className="text-gray-400 hover:text-gray-700 disabled:opacity-30">
                    <ChevronUp size={14} />
                  </button>
                  <button type="button" disabled={idx === types.length - 1 || !!busyId} onClick={() => move(idx, 1)} aria-label="Move down" className="text-gray-400 hover:text-gray-700 disabled:opacity-30">
                    <ChevronDown size={14} />
                  </button>
                </div>

                <div className="flex-1 min-w-0">
                  {editing ? (
                    <input
                      autoFocus
                      value={editLabel}
                      maxLength={40}
                      onChange={(e) => setEditLabel(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") saveLabel(t);
                        if (e.key === "Escape") setEditId(null);
                      }}
                      className="w-full px-2.5 py-1.5 border border-indigo-300 rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                  ) : (
                    <p className={`text-sm font-semibold truncate ${t.isActive ? "text-gray-800" : "text-gray-500"}`}>{t.label}</p>
                  )}
                  <p className="text-[11px] text-gray-400">
                    {t.videoCount || 0} video{t.videoCount === 1 ? "" : "s"}
                    {!t.isActive && " · Hidden from users"}
                  </p>
                </div>

                {busy ? (
                  <Loader2 size={16} className="animate-spin text-indigo-500 shrink-0" />
                ) : editing ? (
                  <button type="button" onClick={() => saveLabel(t)} aria-label="Save name" className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-50 shrink-0">
                    <Check size={16} />
                  </button>
                ) : (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={!!busyId}
                      onClick={() => {
                        setEditId(t._id);
                        setEditLabel(t.label);
                      }}
                      aria-label="Rename"
                      title="Rename"
                      className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      disabled={!!busyId || (t.isActive && visibleCount <= 1)}
                      onClick={() => run(t._id, () => updateYogaType(programId, t._id, { isActive: !t.isActive }), t.isActive ? "Hidden from users" : "Visible to users")}
                      aria-label={t.isActive ? "Hide" : "Show"}
                      title={t.isActive ? (visibleCount <= 1 ? "Keep at least one type visible" : "Hide from users") : "Show to users"}
                      className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 disabled:opacity-30"
                    >
                      {t.isActive ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                    <button
                      type="button"
                      disabled={!!busyId || (t.videoCount || 0) > 0}
                      onClick={() => remove(t)}
                      aria-label="Delete"
                      title={(t.videoCount || 0) > 0 ? "Delete or move its videos first (or hide it)" : "Delete"}
                      className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 disabled:opacity-30"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        <form onSubmit={add} className="flex gap-2">
          <input
            value={newLabel}
            maxLength={40}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="New yoga type, e.g. Morning Stretch"
            className="flex-1 min-w-0 px-3 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
          />
          <button
            type="submit"
            disabled={busyId === "new"}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold disabled:opacity-60 shrink-0"
          >
            {busyId === "new" ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
            Add
          </button>
        </form>
      </div>
    </div>
  );
}
