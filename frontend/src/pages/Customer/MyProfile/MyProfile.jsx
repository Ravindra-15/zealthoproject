// Zealtho - My Profile Page
// Customer profile view with edit, billing link, past appointments, password & logout
// Route: /my-profile (protected, fully-onboarded users)

import { useEffect, useState, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import {
  ArrowLeft,
  Mail,
  Phone,
  MessageCircle,
  Cake,
  MapPin,
  Calendar,
  Shield,
  LogOut,
  Trash2,
} from "lucide-react";

import CustomerNavbar from "../../../components/customer/layout/CustomerNavbar";
import CustomerFooter from "../../../components/customer/layout/CustomerFooter";
import { getViewerTimezone } from "../../../utils/time";

import { useAuth } from "../../../context/AuthContext";

import {
  fetchMyProfile,
  uploadProfilePhoto,
  buildUserPhotoUrl,
  deleteProfilePhoto,
} from "../../../services/customerProfileService";

import { listMyAppointments } from "../../../services/customerAppointmentService";

import EditProfileModal from "./components/EditProfileModal";
import ReportIssueModal from "./components/ReportIssueModal";
import ChangePasswordForm from "./components/ChangePasswordForm";
import PastAppointmentCard from "./components/PastAppointmentCard";
import { safeNextPath } from "../../../utils/profileCompletion";
import { confirmDialog } from "../../../utils/confirmDialog";

export default function MyProfile() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { logout } = useAuth();

  const [user, setUser] = useState(null);
  const [upcomingAppointments, setUpcomingAppointments] = useState([]);
  const [pastAppointments, setPastAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editOpen, setEditOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  // 📸 Photo upload state
  const fileInputRef = useRef(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // ============================================
  // 📥 LOAD PROFILE
  // ============================================
  const loadProfile = async () => {
    try {
      const data = await fetchMyProfile();
      setUser(data);
    } catch (err) {
      // 🔎 Surface the real reason (status + backend message) instead of a
      // generic toast — this call has intermittently failed for already
      // logged-in sessions (works again after logout/login) and the vague
      // message made it impossible to tell why from a bug report alone.
      console.error("[MyProfile] fetchMyProfile failed:", err?.response?.status, err?.response?.data || err.message);
      toast.error(err?.response?.data?.message || `Failed to load profile${err?.response?.status ? ` (${err.response.status})` : ""}`);
    }
  };

  // ============================================
  // 📥 LOAD UPCOMING APPOINTMENTS
  // ============================================
  const loadUpcomingAppointments = async () => {
    try {
      const res = await listMyAppointments({
        bucket: "upcoming",
        limit: 10,
      });

      setUpcomingAppointments(res?.appointments || []);
    } catch {
      // soft fail
    }
  };

  // ============================================
  // 📥 LOAD PAST APPOINTMENTS
  // ============================================
  const loadPastAppointments = async () => {
    try {
      const res = await listMyAppointments({
        bucket: "past",
        limit: 10,
      });

      setPastAppointments(res?.appointments || []);
    } catch {
      // soft fail
    }
  };

  // ============================================
  // 🚀 INITIAL LOAD
  // ============================================
  useEffect(() => {
    (async () => {
      setLoading(true);

      await Promise.all([loadProfile(), loadUpcomingAppointments(), loadPastAppointments()]);

      setLoading(false);
    })();
  }, []);

  // ============================================
  // 👤 "COMPLETE YOUR PROFILE" ARRIVAL
  // ============================================
  // ?complete=1 opens the edit form straight away; after saving, go back to
  // ?next (e.g. the checkout they came from).
  const completing = searchParams.get("complete") === "1";
  const autoOpenedRef = useRef(false);

  useEffect(() => {
    if (!completing) {
      autoOpenedRef.current = false; // re-arm for the next ?complete=1 visit
      return;
    }
    if (!loading && user && !autoOpenedRef.current) {
      autoOpenedRef.current = true;
      setEditOpen(true);
    }
  }, [loading, user, completing]);

  const closeEdit = (saved) => {
    setEditOpen(false);
    if (!completing) return;
    const next = safeNextPath(searchParams.get("next"));
    if (saved && next) navigate(next, { replace: true });
    else setSearchParams({}, { replace: true });
  };

  // ============================================
  // 🚪 LOGOUT
  // ============================================
  const handleLogout = () => {
    logout();

    toast.success("Logged out successfully");

    navigate("/");
  };

  // ============================================
  // 📸 PHOTO HANDLERS
  // ============================================
  const handlePhotoClick = () => {
    fileInputRef.current?.click();
  };

  const handlePhotoChange = async (e) => {
    const file = e.target.files?.[0];

    if (!file) return;

    if (file.size > 2 * 1024 * 1024) {
      toast.error("Photo must be under 2MB");
      return;
    }

    try {
      setUploadingPhoto(true);

      const updated = await uploadProfilePhoto(file);

      setUser(updated);

      toast.success("Photo updated");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to upload photo");
    } finally {
      setUploadingPhoto(false);

      // reset input
      e.target.value = "";
    }
  };

  const handleDeletePhoto = async (e) => {
    e.stopPropagation(); // prevent triggering file picker
    const ok = await confirmDialog({
      title: "Remove your profile photo?",
      message: "You can add a new one any time.",
      confirmLabel: "Remove",
      tone: "danger",
    });
    if (!ok) return;
    try {
      setUploadingPhoto(true);
      const updated = await deleteProfilePhoto();
      setUser(updated);
      toast.success("Photo removed");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to delete photo");
    } finally {
      setUploadingPhoto(false);
    }
  };

  // ============================================
  // 📅 COMPUTED VALUES
  // ============================================
  const memberSince = user?.createdAt
    ? new Date(user.createdAt).toLocaleString("en-US", {
        month: "short",
        year: "numeric",
        timeZone: getViewerTimezone(), // 🌍 viewer's own zone, not the browser's bare default
      })
    : "—";

  // const fullPhone = user?.whatsapp ? `+${user.whatsapp}` : "—";
  const fullPhone = user?.whatsapp
    ? `+${user.whatsapp}`
    : user?.phone
      ? `+${user.phone}`
      : "—";
  // 🎂 DOB is a calendar date (stored at UTC midnight) — format in UTC so it never shifts a day
  const dob = user?.dob
    ? new Date(user.dob).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "—";

  // ============================================
  // ⏳ LOADING
  // ============================================
  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-gray-500 text-sm">Loading your profile...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <CustomerNavbar />

      <main className="flex-1 max-w-[1400px] w-full mx-auto px-4 sm:px-6 lg:px-10 py-8">
        {/* BACK BUTTON */}
        <button
          onClick={() => navigate(-1)}
          className="flex items-center gap-2 text-gray-500 hover:text-orange-500 text-sm mb-6 transition-colors"
        >
          <ArrowLeft size={18} />
          Back
        </button>

        {/* PAGE HEADER */}
        <div className="text-center mb-8">
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800">
            My Profile
          </h1>

          <p className="text-gray-500 text-sm mt-1">
            Manage your identity, view clinical history, and secure your account
          </p>
        </div>

        {/* ============================================ */}
        {/* 👤 PROFILE CARD */}
        {/* ============================================ */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-[0_1px_3px_rgba(16,24,40,0.04)] p-6 sm:p-8 mb-6">
          {/* PHOTO */}
          <div className="flex flex-col items-center mb-6">
            <div className="relative">
              <div
                onClick={handlePhotoClick}
                className="w-24 h-24 rounded-full bg-gray-100 border border-gray-200 flex items-center justify-center overflow-hidden cursor-pointer hover:opacity-90 transition-opacity"
              >
                {user?.profilePhoto ? (
                  <img
                    src={buildUserPhotoUrl(user.profilePhoto, user.updatedAt)}
                    alt="profile"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-2xl font-bold text-gray-400">
                    {user?.fullName?.[0]?.toUpperCase() || "U"}
                  </span>
                )}

                {uploadingPhoto && (
                  <div className="absolute inset-0 bg-black/40 flex items-center justify-center text-white text-xs font-medium rounded-full">
                    ...
                  </div>
                )}
              </div>

              {/* 🗑️ Delete icon — outside, top-right */}
              {user?.profilePhoto && (
                <button
                  onClick={handleDeletePhoto}
                  type="button"
                  className="absolute -top-1 -right-1 w-7 h-7 bg-red-500 hover:bg-red-600 rounded-full flex items-center justify-center text-white shadow-md transition-colors"
                  title="Remove photo"
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>

            <button
              onClick={handlePhotoClick}
              className="mt-3 text-sm text-gray-500 hover:text-orange-500 transition-colors"
            >
              {uploadingPhoto ? "Uploading..." : "Add Profile Photo"}
            </button>

            {/* Hidden input */}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handlePhotoChange}
              className="hidden"
            />
          </div>

          {/* INFO CARD */}
          <div className="bg-white border border-gray-200 rounded-xl p-5 mb-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="flex-1 min-w-0">
                <h2 className="text-lg font-bold text-gray-800">
                  {user?.fullName || "—"}
                </h2>

                {/* nickname · location · member since — one row */}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 mt-1 text-sm text-gray-600">
                  <span className="text-orange-500 font-medium">{user?.nickName || "—"}</span>

                  <span className="flex items-center gap-1.5">
                    <MapPin size={14} className="text-gray-400 shrink-0" />
                    {user?.city
                      ? [user.city, user.state, user.country].filter(Boolean).join(", ") +
                        (user.pincode ? ` - ${user.pincode}` : "")
                      : "—"}
                  </span>

                  <span className="flex items-center gap-1.5">
                    <Calendar size={14} className="text-gray-400 shrink-0" />
                    Member since {memberSince}
                  </span>
                </div>

                {/* contact tiles */}
                <div className="flex flex-wrap gap-3 mt-4">
                  {[
                    { icon: Mail, label: "Email", value: user?.email || "—" },
                    { icon: Phone, label: "Phone Number", value: fullPhone },
                    {
                      icon: MessageCircle,
                      label: "WhatsApp Number",
                      // empty → WhatsApp updates go to the phone number
                      value: user?.whatsappNumber ? `+${user.whatsappNumber}` : "Same as phone",
                    },
                    { icon: Cake, label: "Date of Birth", value: dob },
                  ].map(({ icon: Icon, label, value }) => (
                    <div
                      key={label}
                      className="w-full sm:w-auto sm:min-w-[200px] max-w-full bg-white border border-gray-200 rounded-lg px-4 py-2.5"
                    >
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-gray-800">
                        <Icon size={13} className="text-gray-500" />
                        {label}
                      </p>
                      <p className="text-sm text-gray-600 mt-0.5 break-all">{value}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* ACTIONS */}
              <div className="flex flex-col gap-2 shrink-0">
                <button
                  onClick={() => setEditOpen(true)}
                  className="border border-gray-200 hover:border-orange-400 hover:text-orange-500 text-gray-700 text-sm font-semibold px-6 py-2.5 rounded-full transition-colors"
                >
                  Edit Profile
                </button>

                <button
                  onClick={() => navigate("/my-plans-and-billings")}
                  className="bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold px-6 py-2.5 rounded-full shadow-[0_4px_14px_rgba(249,115,22,0.35)] transition-colors"
                >
                  My Plans and Billings
                </button>
              </div>
            </div>
          </div>

          {/* PRIVACY */}
          <div className="bg-orange-50 border border-orange-100 rounded-xl p-4 flex items-start gap-3">
            <Shield size={18} className="text-orange-500 shrink-0 mt-0.5" />

            <div>
              <p className="font-semibold text-gray-800 text-sm">
                Privacy Protection
              </p>

              <p className="text-gray-600 text-xs mt-0.5">
                Your contact number is masked from all instructors and doctors
                to protect your privacy.
              </p>
            </div>
          </div>
        </div>

        {/* ============================================ */}
        {/* 🗓️ UPCOMING APPOINTMENTS */}
        {/* ============================================ */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-[0_1px_3px_rgba(16,24,40,0.04)] p-6 sm:p-8 mb-6">
          <div className="flex items-center justify-between gap-3 mb-5">
            <h3 className="text-lg sm:text-xl font-bold text-gray-800">
              Upcoming Appointments
            </h3>
            {upcomingAppointments.length > 0 && (
              <button
                type="button"
                onClick={() => navigate("/my-appointments")}
                className="text-sm font-semibold text-orange-500 hover:text-orange-600 shrink-0 transition-colors"
              >
                View All
              </button>
            )}
          </div>

          {upcomingAppointments.length === 0 ? (
            <p className="text-sm text-gray-400">No upcoming appointments.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {upcomingAppointments.map((apt) => (
                <PastAppointmentCard
                  key={apt._id || apt.id}
                  appointment={apt}
                />
              ))}
            </div>
          )}
        </div>

        {/* ============================================ */}
        {/* 📅 PAST APPOINTMENTS */}
        {/* ============================================ */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-[0_1px_3px_rgba(16,24,40,0.04)] p-6 sm:p-8 mb-6">
          <h3 className="text-lg sm:text-xl font-bold text-gray-800 mb-5">
            Past Appointments
          </h3>

          {pastAppointments.length === 0 ? (
            <p className="text-sm text-gray-400">No past appointments yet.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {pastAppointments.map((apt) => (
                <PastAppointmentCard
                  key={apt._id || apt.id}
                  appointment={apt}
                />
              ))}
            </div>
          )}
        </div>

        {/* ============================================ */}
        {/* ⚙️ SETTINGS */}
        {/* ============================================ */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-[0_1px_3px_rgba(16,24,40,0.04)] p-6 sm:p-8">
          <div className="flex items-center gap-2 mb-1">
            <Shield size={16} className="text-orange-500" />

            <h3 className="text-base font-bold text-gray-800">Settings</h3>
          </div>

          <p className="text-gray-500 text-xs mb-6">
            Manage your password and connected accounts
          </p>

          <ChangePasswordForm />

          {/* 🛟 Report an Issue */}
          <div className="mt-8 pt-6 border-t border-gray-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-gray-800">Facing a problem?</p>
              <p className="text-xs text-gray-500">Tell us and our team will look into it. Replies show up in My Enquiries.</p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => navigate("/my-enquiries")}
                className="w-full sm:w-auto border border-gray-200 hover:bg-gray-50 text-orange-500 text-sm font-semibold px-6 py-2.5 rounded-full transition-colors"
              >
                My Enquiries
              </button>
              <button
                type="button"
                onClick={() => setReportOpen(true)}
                className="w-full sm:w-auto border border-gray-200 hover:bg-gray-50 text-orange-500 text-sm font-semibold px-6 py-2.5 rounded-full transition-colors"
              >
                Report an Issue
              </button>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-gray-100">
            <button
              onClick={handleLogout}
              className="flex items-center justify-center gap-2 w-full sm:w-auto border border-red-200 hover:bg-red-50 text-red-600 text-sm font-semibold px-6 py-2.5 rounded-full transition-colors"
            >
              <LogOut size={16} />
              Sign Out
            </button>
          </div>
        </div>
      </main>

      <CustomerFooter />

      {/* 🛟 REPORT AN ISSUE MODAL */}
      <ReportIssueModal isOpen={reportOpen} onClose={() => setReportOpen(false)} />

      {/* EDIT MODAL */}
      {editOpen && (

        <EditProfileModal
          user={user}
          onClose={() => closeEdit(false)}
          onUpdated={(updated) => {
            setUser(updated);
            closeEdit(true);
          }}
        />
      )}
    </div>
  );
}
