/**
 * ============================================
 * ADMIN MODULE — Clinical Video CMS Page
 * ============================================
 * yogat20      → yoga type dropdown (normal/chair/high intensity)
 * weekly progs → no dropdown, single video stream + total count card
 *
 * Auto-blocks Zealtho. Pulls programId from SelectedProgramContext.
 * ============================================
 */

import React, { useEffect, useState, useCallback } from "react";
import { Video, Settings2 } from "lucide-react";
import toast from "react-hot-toast";

import AdminPageHeader from "../../../components/admin/common/AdminPageHeader";
import { useSelectedProgram } from "../../../context/SelectedProgramContext";
import { useAdminAuth } from "../../../context/AdminAuthContext";
import {
  listVideos,
  createVideo,
  updateVideo,
  deleteVideo,
} from "../../../services/adminClinicalVideoService";

import VideoUploadForm from "./components/VideoUploadForm";
import VideosList from "./components/VideosList";
import YogaTypeManager from "./components/YogaTypeManager";
import { listYogaTypes } from "../../../services/adminYogaTypeService";
import { confirmDialog } from "../../../utils/confirmDialog";

// 🗓️ Programs that use a single video stream (no yoga type)
// (Diabmukt now has the same 3 categories as YogaT20)
const WEEKLY_PROGRAMS = ["mommyfit", "slimfitter"];

// 🧘 Yoga type options (yogat20 only)
export const YOGA_TYPES = [
  { id: "normal_yoga", label: "Normal Yoga", shortLabel: "Normal", color: "bg-indigo-500" },
  { id: "chair_yoga", label: "Chair Yoga", shortLabel: "Chair", color: "bg-orange-500" },
  { id: "high_intensity", label: "High Intensity Yoga", shortLabel: "High Intensity", color: "bg-red-500" },
];

// 🏷️ Per-program display names for the same 3 categories
const YOGA_TYPE_LABELS = {
  diabmukt: { high_intensity: { label: "Yoga for Diabetes", shortLabel: "Yoga for Diabetes" } },
};
const yogaTypesFor = (programId) =>
  YOGA_TYPES.map((t) => ({ ...t, ...(YOGA_TYPE_LABELS[programId]?.[t.id] || {}) }));

// 🧘 YogaT20's yoga types are managed by the super admin (Manage Yoga Types)
const MANAGED_TYPE_PROGRAMS = ["yogat20"];
const TYPE_COLORS = ["bg-indigo-500", "bg-orange-500", "bg-red-500", "bg-emerald-500", "bg-sky-500", "bg-pink-500", "bg-amber-500", "bg-violet-500"];

const ClinicalVideoCMS = ({ isFreeTrialMode = false }) => {
  const { selectedProgramId, selectedProgram } = useSelectedProgram();
  // 🛡️ Only the super admin can delete videos
  const { isSuperAdmin } = useAdminAuth();

  const isZealtho = selectedProgramId === "zealtho";
  const isWeekly = WEEKLY_PROGRAMS.includes(selectedProgramId);

  // 🧘 Yoga type — only relevant for yogat20. Weekly programs force normal_yoga.
  const [selectedYogaType, setSelectedYogaType] = useState("normal_yoga");

  const [videos, setVideos] = useState([]);
  const [loadingList, setLoadingList] = useState(false);
  const [editingVideo, setEditingVideo] = useState(null);


  // 🧘 managed yoga types (YogaT20) — includes hidden ones, with video counts
  const isManagedTypes = MANAGED_TYPE_PROGRAMS.includes(selectedProgramId);
  const [typesState, setTypesState] = useState({ programId: null, types: null });
  const [showTypeManager, setShowTypeManager] = useState(false);
  const [typesVersion, setTypesVersion] = useState(0); // +1 → reload (after edits / uploads)
  const loadTypes = useCallback(() => setTypesVersion((v) => v + 1), []);
  // only the loaded list for THIS program counts
  const managedTypes = isManagedTypes && typesState.programId === selectedProgramId ? typesState.types : null;
  useEffect(() => {
    if (!isManagedTypes) return undefined;
    let alive = true;
    listYogaTypes(selectedProgramId)
      .then((types) => alive && setTypesState({ programId: selectedProgramId, types }))
      .catch((err) => alive && toast.error(err?.response?.data?.message || "Failed to load yoga types"));
    return () => {
      alive = false;
    };
  }, [isManagedTypes, selectedProgramId, typesVersion]);

  // The yoga type actually used for queries (weekly = always normal_yoga).
  // A type that was just deleted falls back to the first one.
  const managedKeys = managedTypes?.length ? managedTypes.map((t) => t.key) : null;
  const effectiveYogaType = isWeekly
    ? "normal_yoga"
    : managedKeys && !managedKeys.includes(selectedYogaType)
      ? managedKeys[0]
      : selectedYogaType;

  // ✋ switching tab / program / trial mode cancels an open edit
  useEffect(() => {
    setEditingVideo(null);
  }, [selectedProgramId, effectiveYogaType, isFreeTrialMode]);

  // 📥 Load videos
  const loadVideos = useCallback(async () => {
    if (isZealtho) {
      setVideos([]);
      return;
    }
    setLoadingList(true);
    try {
      const data = await listVideos({
        programId: selectedProgramId,
        yogaType: effectiveYogaType,
        isFreeTrial: isFreeTrialMode,
      });
      setVideos(data);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to load videos");
      setVideos([]);
    } finally {
      setLoadingList(false);
    }
  }, [selectedProgramId, effectiveYogaType, isZealtho, isFreeTrialMode]);

  useEffect(() => {
    loadVideos();
  }, [loadVideos]);

  // 📤 Upload
  const handleUpload = async (formPayload) => {
    try {
      await createVideo({
        programId: selectedProgramId,
        yogaType: effectiveYogaType,
        isFreeTrial: isFreeTrialMode,
        ...formPayload,
      });
      toast.success("Video uploaded successfully");
      loadVideos();
      loadTypes(); // refresh per-type video counts
      return true;
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to upload video");
      return false;
    }
  };

  // 🗑️ Delete
  const handleDelete = async (video) => {
    const ok = await confirmDialog({
      title: "Delete this video?",
      message: `“${video.title}” will be deleted. This can't be undone.`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return;

    try {
      await deleteVideo(video._id);
      toast.success("Video deleted");
      loadVideos();
      loadTypes();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to delete video");
    }
  };

  // ✏️ Edit
  const formRef = React.useRef(null);
  const handleEdit = (video) => {
    setEditingVideo(video);
    setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 50);
  };
  const handleCancelEdit = () => setEditingVideo(null);
  const handleUpdate = async (id, payload) => {
    try {
      await updateVideo(id, payload);
      toast.success("Video updated successfully");
      setEditingVideo(null);
      loadVideos();
      return true;
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to update video");
      return false;
    }
  };

  // 🚫 Zealtho fallback
  if (isZealtho) {
    return (
      <div className="space-y-6">
        <AdminPageHeader
          title="Clinical Video CMS"
          subtitle="Upload, manage, and track engagement for educational content"
        />
        <div className="bg-white rounded-2xl border border-gray-100 shadow-[0_1px_3px_rgba(16,24,40,0.04)] p-10 text-center">
          <p className="text-base font-semibold text-gray-800 mb-2">
            Videos are not managed for Zealtho
          </p>
          <p className="text-sm text-gray-500 max-w-md mx-auto">
            Zealtho is the parent platform — clinical videos belong to child
            programs. Switch using the sidebar dropdown to manage videos.
          </p>
        </div>
      </div>
    );
  }

  // 🚫 Free-trial mode is YogaT20-only — guard against viewing this with a
  // different program selected (e.g. switched away while this tab was open)
  if (isFreeTrialMode && selectedProgramId !== "yogat20") {
    return (
      <div className="space-y-6">
        <AdminPageHeader
          title="Free Trial Videos"
          subtitle="YogaT20-only — isolated video pool for free trial users"
        />
        <div className="bg-white rounded-2xl border border-gray-100 shadow-[0_1px_3px_rgba(16,24,40,0.04)] p-10 text-center">
          <p className="text-base font-semibold text-gray-800 mb-2">
            Free trial videos are only available for YogaT20
          </p>
          <p className="text-sm text-gray-500 max-w-md mx-auto">
            Switch to YogaT20 using the sidebar dropdown to manage trial videos.
          </p>
        </div>
      </div>
    );
  }

  const programYogaTypes =
    isManagedTypes && managedTypes?.length
      ? managedTypes.map((t, i) => ({
          id: t.key,
          label: t.label,
          shortLabel: t.label,
          color: TYPE_COLORS[i % TYPE_COLORS.length],
          hidden: !t.isActive,
        }))
      : yogaTypesFor(selectedProgramId);
  const currentYogaType =
    programYogaTypes.find((t) => t.id === effectiveYogaType) || programYogaTypes[0];

    

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title={isFreeTrialMode ? "Free Trial Videos" : "Clinical Video CMS"}
        subtitle={
          isFreeTrialMode
            ? "Isolated video pool shown only to free trial users — never mixed with regular videos"
            : `Upload, manage, and track engagement for ${selectedProgram.label}`
        }
      />

      {/* ============================================ */}
      {/* 📊 TOTAL VIDEOS COUNT                         */}
      {/* ============================================ */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-[0_1px_3px_rgba(16,24,40,0.04)] p-5 sm:p-6 inline-flex items-center gap-4">
        <div className="w-11 h-11 rounded-xl bg-indigo-50 flex items-center justify-center">
          <Video size={20} className="text-indigo-600" />
        </div>
        <div>
          <p className="text-2xl font-bold text-gray-900 leading-none">
            {loadingList ? "—" : videos.length}
          </p>
          <p className="text-xs text-gray-500 mt-1">Total Videos</p>
        </div>
      </div>

      {/* ============================================ */}
      {/* 🧘 YOGA TYPE SELECTOR — horizontal row (yogat20 only) */}
      {/* ============================================ */}
      {!isWeekly && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-[0_1px_3px_rgba(16,24,40,0.04)] p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3 mb-3">
            <label className="text-xs font-semibold text-gray-600 block">
              Yoga Type
            </label>
            {isManagedTypes && isSuperAdmin && !isFreeTrialMode && managedTypes && (
              <button
                type="button"
                onClick={() => setShowTypeManager(true)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
              >
                <Settings2 size={14} />
                Manage Yoga Types
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2.5">
            {programYogaTypes.map((t) => {
              const isActive = effectiveYogaType === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedYogaType(t.id)}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border transition-all ${
                    isActive
                      ? "bg-indigo-600 border-indigo-600 text-white shadow-[0_4px_14px_rgba(79,70,229,0.25)]"
                      : "bg-white border-gray-200 text-gray-600 hover:border-indigo-300 hover:bg-indigo-50/40"
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      isActive ? "bg-white" : t.color
                    }`}
                  />
                  {t.label}
                  {t.hidden && (
                    <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${isActive ? "bg-white/20" : "bg-gray-100 text-gray-500"}`}>
                      Hidden
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ============================================ */}
      {/* 📤 UPLOAD FORM                                */}
      {/* ============================================ */}
      <div ref={formRef}>
        {/* key → the form resets when the tab / program / trial mode changes */}
        <VideoUploadForm
          key={`${selectedProgramId}-${effectiveYogaType}-${isFreeTrialMode ? "trial" : "regular"}`}
          yogaTypeLabel={isWeekly ? selectedProgram.label : currentYogaType.label}
          uploadButtonText={isWeekly ? "Upload Video" : `Upload ${currentYogaType.shortLabel} Video`}
          onUpload={handleUpload}
          editingVideo={editingVideo}
          onUpdate={handleUpdate}
          onCancelEdit={handleCancelEdit}
        />
      </div>

      {/* ============================================ */}
      {/* 📋 VIDEOS LIST                                */}
      {/* ============================================ */}
      <VideosList
        videos={videos}
        loading={loadingList}
        yogaTypeLabel={isWeekly ? selectedProgram.label : currentYogaType.label}
        onDelete={isSuperAdmin ? handleDelete : undefined}
        onEdit={handleEdit}
      />

      {showTypeManager && managedTypes && (
        <YogaTypeManager
          programId={selectedProgramId}
          types={managedTypes}
          onClose={() => setShowTypeManager(false)}
          onChanged={loadTypes}
        />
      )}
    </div>
  );
};

export default ClinicalVideoCMS;