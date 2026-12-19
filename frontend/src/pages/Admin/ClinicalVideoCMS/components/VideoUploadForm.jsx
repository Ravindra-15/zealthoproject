/**
 * ============================================
 * ADMIN MODULE — Video Upload / Edit Form
 * ============================================
 * Create mode (default) OR edit mode when `editingVideo` is passed.
 * Schedule = publish TIME (default 04:00) + optional DATE, both read in
 * EACH USER's own timezone (backend utils/videoSchedule.js):
 *   no date   → regular queue; users get it from the next publish time
 *   with date → special video for that date, live from that local time
 * (Older videos with a UTC `publishAt` still work; editing converts them.)
 * Thumbnail derived from the YouTube URL on the backend (no upload here).
 * ============================================
 */

import React, { useState, useRef, useEffect } from "react";
import { Upload, Calendar, Clock, ChevronUp, ChevronDown, X } from "lucide-react";
import toast from "react-hot-toast";

const initialForm = {
  title: "",
  videoUrl: "",
};

const DEFAULT_HOUR = 4; // 🌅 videos go live at 4:00 AM, users' local time
const DEFAULT_MINUTE = 0;

const pad2 = (n) => String(n).padStart(2, "0");
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);

// ──────────────────────────────────────────────
// 🎡 Single scroll wheel (alarm-style)
// ──────────────────────────────────────────────
const ITEM_H = 40; // px per row

function Wheel({ values, value, onChange, ariaLabel }) {
  const ref = useRef(null);
  const programmatic = useRef(false);
  const scrollTimer = useRef(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const idx = values.indexOf(value);
    if (idx < 0) return;
    programmatic.current = true;
    el.scrollTop = idx * ITEM_H;
    const t = setTimeout(() => {
      programmatic.current = false;
    }, 60);
    return () => clearTimeout(t);
  }, [value, values]);

  const handleScroll = () => {
    if (programmatic.current) return;
    const el = ref.current;
    if (!el) return;
    if (scrollTimer.current) clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => {
      const idx = Math.round(el.scrollTop / ITEM_H);
      const clamped = Math.max(0, Math.min(values.length - 1, idx));
      const v = values[clamped];
      if (v !== value) onChange(v);
    }, 120);
  };

  const nudge = (dir) => {
    const idx = values.indexOf(value);
    const next = Math.max(0, Math.min(values.length - 1, idx + dir));
    onChange(values[next]);
  };

  return (
    <div className="flex flex-col items-center">
      <button
        type="button"
        onClick={() => nudge(-1)}
        className="text-gray-400 hover:text-indigo-600 transition-colors"
        aria-label={`${ariaLabel} up`}
      >
        <ChevronUp size={18} />
      </button>

      <div className="relative" style={{ height: ITEM_H * 3 }}>
        <div
          className="absolute left-0 right-0 top-1/2 -translate-y-1/2 rounded-lg bg-indigo-50 border border-indigo-100 pointer-events-none z-0"
          style={{ height: ITEM_H }}
        />
        <div
          ref={ref}
          onScroll={handleScroll}
          className="no-scrollbar overflow-y-auto snap-y snap-mandatory relative z-10"
          style={{ height: ITEM_H * 3, width: 56 }}
        >
          <div style={{ height: ITEM_H }} />
          {values.map((v) => (
            <div
              key={v}
              className={`snap-center flex items-center justify-center text-sm font-semibold transition-colors ${
                v === value ? "text-indigo-700" : "text-gray-400"
              }`}
              style={{ height: ITEM_H }}
            >
              {pad2(v)}
            </div>
          ))}
          <div style={{ height: ITEM_H }} />
        </div>
      </div>

      <button
        type="button"
        onClick={() => nudge(1)}
        className="text-gray-400 hover:text-indigo-600 transition-colors"
        aria-label={`${ariaLabel} down`}
      >
        <ChevronDown size={18} />
      </button>
    </div>
  );
}

const VideoUploadForm = ({
  yogaTypeLabel,
  uploadButtonText = "Upload Video",
  onUpload,
  editingVideo = null,
  onUpdate,
  onCancelEdit,
}) => {
  const isEditing = !!editingVideo;

  const [form, setForm] = useState(initialForm);
  const [date, setDate] = useState(""); // yyyy-mm-dd (UTC)
  const [hour, setHour] = useState(DEFAULT_HOUR);
  const [minute, setMinute] = useState(DEFAULT_MINUTE);
  const [submitting, setSubmitting] = useState(false);

  // 🔄 When an editingVideo is set, hydrate the form from it (UTC fields)
  useEffect(() => {
    if (!editingVideo) {
      setForm(initialForm);
      setDate("");
      setHour(DEFAULT_HOUR);
      setMinute(DEFAULT_MINUTE);
      return;
    }
    setForm({
      title: editingVideo.title || "",
      videoUrl: editingVideo.videoUrl || "",
    });
    const [th, tm] = String(editingVideo.publishTime || "").split(":").map(Number);
    if (editingVideo.publishDate || editingVideo.publishTime) {
      setDate(editingVideo.publishDate || "");
      setHour(Number.isInteger(th) ? th : DEFAULT_HOUR);
      setMinute(Number.isInteger(tm) ? tm : DEFAULT_MINUTE);
    } else if (editingVideo.publishAt) {
      // older video with a fixed UTC instant — shown as that date/time
      const d = new Date(editingVideo.publishAt);
      setDate(
        `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
      );
      setHour(d.getUTCHours());
      setMinute(d.getUTCMinutes());
    } else {
      setDate("");
      setHour(DEFAULT_HOUR);
      setMinute(DEFAULT_MINUTE);
    }
  }, [editingVideo]);

  const handleChange = (e) => {
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const clearSchedule = () => {
    setDate("");
    setHour(DEFAULT_HOUR);
    setMinute(DEFAULT_MINUTE);
  };

  const clearForm = () => {
    setForm(initialForm);
    clearSchedule();
  };

  const publishTime = `${pad2(hour)}:${pad2(minute)}`;
  const isDefaultTime = hour === DEFAULT_HOUR && minute === DEFAULT_MINUTE;

  const handleSubmit = async () => {
    if (submitting) return;
    if (!form.title.trim()) return toast.error("Title is required");
    if (!form.videoUrl.trim()) return toast.error("Video URL is required");

    const payload = {
      title: form.title.trim(),
      videoUrl: form.videoUrl.trim(),
      publishTime, // users' local time
      publishDate: date || null, // null → regular queue
    };

    setSubmitting(true);
    const success = isEditing
      ? await onUpdate(editingVideo._id, payload)
      : await onUpload(payload);
    setSubmitting(false);

    if (success && !isEditing) clearForm();
    // in edit mode the parent closes edit mode, which re-hydrates the form
  };

  const inputClass =
    "w-full px-3 py-2.5 bg-white border border-gray-200 rounded-xl text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-colors";
  const labelClass = "text-xs font-semibold text-gray-600 mb-1.5 block";

  return (
    <div
      className={`bg-white rounded-2xl border shadow-[0_1px_3px_rgba(16,24,40,0.04)] p-5 sm:p-6 ${
        isEditing ? "border-indigo-300 ring-1 ring-indigo-200" : "border-gray-100"
      }`}
    >
      <style>{`
        .no-scrollbar::-webkit-scrollbar { display: none; }
        .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* LEFT — core fields */}
        <div>
          <div className="flex items-start gap-3 mb-5">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 flex items-center justify-center shrink-0">
              <Upload size={16} className="text-indigo-600" />
            </div>
            <div className="min-w-0">
              <p className="font-bold text-gray-900 text-sm">
                {isEditing ? "Edit Video" : "Upload New Video"}
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                {isEditing
                  ? "Update this video's details"
                  : `Add content to your program (${yogaTypeLabel})`}
              </p>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label htmlFor="title" className={labelClass}>
                Video Title *
              </label>
              <input
                id="title"
                name="title"
                type="text"
                value={form.title}
                onChange={handleChange}
                placeholder="e.g. Introduction to Healthy Eating"
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="videoUrl" className={labelClass}>
                Video URL (YouTube) *
              </label>
              <input
                id="videoUrl"
                name="videoUrl"
                type="url"
                value={form.videoUrl}
                onChange={handleChange}
                placeholder="https://youtube.com/watch?v=..."
                className={inputClass}
              />
              <p className="text-[11px] text-gray-400 mt-1">
                Thumbnail is generated automatically from this link.
              </p>
            </div>
          </div>
        </div>

        {/* RIGHT — schedule */}
        <div>
          <p className="font-bold text-gray-900 text-sm mb-4 flex items-center gap-2">
            <Clock size={15} className="text-indigo-600" />
            Publish Schedule
          </p>

          <div className="rounded-xl border border-gray-200 bg-gray-50/50 p-4">
            <label htmlFor="schedDate" className={labelClass}>
              Specific Date (optional)
            </label>
            <div className="relative">
              <input
                id="schedDate"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className={`${inputClass} pr-10`}
              />
              <Calendar
                size={16}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
              />
            </div>

            <div className="mt-4">
              <div className="flex items-center justify-between gap-2">
                <p className={labelClass}>Publish Time (each user's local time, 24-hour)</p>
                {!isDefaultTime && (
                  <button
                    type="button"
                    onClick={() => {
                      setHour(DEFAULT_HOUR);
                      setMinute(DEFAULT_MINUTE);
                    }}
                    className="text-[11px] font-semibold text-indigo-600 hover:underline mb-1.5"
                  >
                    Reset to 04:00
                  </button>
                )}
              </div>
              <div className="flex items-center justify-center gap-3 py-1">
                <Wheel values={HOURS} value={hour} onChange={setHour} ariaLabel="Hour" />
                <span className="text-xl font-bold text-gray-400 pb-0.5">:</span>
                <Wheel values={MINUTES} value={minute} onChange={setMinute} ariaLabel="Minute" />
              </div>
            </div>

            {date ? (
              <div className="mt-3 flex items-center justify-between gap-3 rounded-lg bg-indigo-50 border border-indigo-100 px-3 py-2">
                <p className="text-xs text-indigo-700 font-medium">
                  Special video: goes live on {date} at {publishTime} in each user's own time (for 24 hours)
                </p>
                <button
                  type="button"
                  onClick={() => setDate("")}
                  className="text-xs font-semibold text-indigo-600 hover:underline shrink-0"
                >
                  Clear date
                </button>
              </div>
            ) : (
              <p className="text-[11px] text-gray-500 mt-3 leading-relaxed">
                Joins the daily queue — users get it from the next{" "}
                <span className="font-semibold">{publishTime}</span> in their own time
                {isDefaultTime ? " (the default 4 AM)" : ""}. Pick a date to publish it as that day's special video.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* ACTIONS */}
      <div className="flex flex-col sm:flex-row gap-3 mt-6">
        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitting}
          className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors shadow-sm disabled:opacity-60 disabled:cursor-not-allowed"
        >
          <Upload size={16} />
          {submitting
            ? isEditing
              ? "Saving..."
              : "Uploading..."
            : isEditing
              ? "Save Changes"
              : uploadButtonText}
        </button>

        {isEditing && (
          <button
            type="button"
            onClick={onCancelEdit}
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-white border border-gray-200 text-gray-600 text-sm font-semibold hover:bg-gray-50 transition-colors disabled:opacity-60"
          >
            <X size={16} />
            Cancel
          </button>
        )}
      </div>
    </div>
  );
};

export default VideoUploadForm;