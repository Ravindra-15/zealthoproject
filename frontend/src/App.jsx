/**
 * ============================================
 * APP — Main Routing Configuration
 * ============================================
 */

import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
} from "react-router-dom";

import LandingPage from "./pages/Customer/Landing/LandingPage";
// 👤 CUSTOMER PAGES
import Signup from "./pages/Signup/Signup";
import ScrollToTop from "./components/common/ScrollToTop";
import { GoogleOAuthProvider } from "@react-oauth/google";
import OtpVerification from "./pages/Signup/OtpVerification";
import ProfileStepOne from "./pages/Signup/ProfileStepOne";
import ProfileStepTwo from "./pages/Signup/ProfileStepTwo";

import Login from "./pages/Customer/Login/Login";
import ForgotPassword from "./pages/Customer/ForgotPassword/ForgotPassword";
import ResetOtp from "./pages/Customer/ForgotPassword/ResetOtp";
import ResetPassword from "./pages/Customer/ForgotPassword/ResetPassword";
import ProtectedRoute from "./components/common/ProtectedRoute";
import BookDoctor from "./pages/Customer/BookDoctor/BookDoctor";

import DoctorDetail from "./pages/Customer/BookDoctor/DoctorDetail";
import Checkout from "./pages/Customer/Checkout/Checkout";
import PaypalReturn from "./pages/Customer/Checkout/PaypalReturn";
import Confirmation from "./pages/Customer/Confirmation/Confirmation";
import MyAppointments from "./pages/Customer/MyAppointments/MyAppointments";
import BodyProfileWizard from "./pages/Customer/BodyProfile/BodyProfileWizard";

import SelectTenure from "./pages/Customer/Programs/SelectTenure";
import ProgramCheckout from "./pages/Customer/Programs/ProgramCheckout";
import ProgramSuccess from "./pages/Customer/Programs/ProgramSuccess";
import ProgramDashboard from "./pages/Customer/Programs/ProgramDashboard";
import ProtectedProgramRoute from "./components/common/ProtectedProgramRoute";

import MyProfile from "./pages/Customer/MyProfile/MyProfile";
import CustomerNotifications from "./pages/Customer/Notifications/Notifications";
import MyEnquiries from "./pages/Customer/MyEnquiries/MyEnquiries";
import MyEnquiryDetail from "./pages/Customer/MyEnquiries/MyEnquiryDetail";
import MyPlansAndBillings from "./pages/Customer/MyPlansAndBillings/MyPlansAndBillings";
import Receipt from "./pages/Customer/Receipt/Receipt";

import PrivacyPolicy from "./pages/Customer/PrivacyPolicy/PrivacyPolicy";
import ReferAndEarnPage from "./pages/Customer/ReferAndEarn/ReferAndEarnPage";
import TermsOfUse from "./pages/Customer/TermsOfUse/TermsOfUse";
import About from "./pages/Customer/About/About";

// 🔐 ADMIN PAGES & GUARDS
import AdminLayout from "./components/admin/layout/AdminLayout";
import Dashboard from "./pages/Admin/Dashboard/Dashboard";
import AnalyticsFullView from "./pages/Admin/Analytics/AnalyticsFullView";
import AdminLogin from "./pages/Admin/Login/AdminLogin";
import ProtectedAdminRoute from "./components/admin/auth/ProtectedAdminRoute";
import DoctorDirectory from "./pages/Admin/Doctors/DoctorDirectory";
import AddDoctor from "./pages/Admin/Doctors/AddDoctor";
import DoctorProfile from "./pages/Admin/Doctors/DoctorProfile";
import DoctorFeedback from "./pages/Admin/Doctors/DoctorFeedback";
import EditDoctor from "./pages/Admin/Doctors/EditDoctor";
import UserDirectory from "./pages/Admin/Users/UserDirectory";
import UserProfile from "./pages/Admin/Users/UserProfile";
import EditUser from "./pages/Admin/Users/EditUser";
import AppointmentLog from "./pages/Admin/Appointments/AppointmentLog";

import Enquiries from "./pages/Admin/Enquiries/Enquiries";
import EnquiryDetail from "./pages/Admin/Enquiries/EnquiryDetail";
import EnquiryBoard from "./pages/Admin/Enquiries/EnquiryBoard";
import EnquiryDeskSettings from "./pages/Admin/Enquiries/EnquiryDeskSettings";
import SupportEnquiry from "./pages/Customer/Support/SupportEnquiry";
import ReportedIssues from "./pages/Admin/Issues/ReportedIssues";
import Messages from "./pages/Admin/Messages/Messages";
import FinancialReports from "./pages/Admin/FinancialReports/FinancialReports";
import AdminReceipt from "./pages/Admin/FinancialReports/AdminReceipt";
import SubscriptionConfigurator from "./pages/Admin/SubscriptionConfigurator/SubscriptionConfigurator";
import AddEditPlan from "./pages/Admin/SubscriptionConfigurator/AddEditPlan";
import ClinicalVideoCMS from "./pages/Admin/ClinicalVideoCMS/ClinicalVideoCMS";
import FreeTrialVideos from "./pages/Admin/ClinicalVideoCMS/FreeTrialVideos";
import TrialApprovals from "./pages/Admin/TrialApprovals/TrialApprovals";
import HabitConfigurator from "./pages/Admin/HabitConfigurator/HabitConfigurator";
import BodyProfileConfigurator from "./pages/Admin/BodyProfileConfigurator/BodyProfileConfigurator";
import LegalContentEditor from "./pages/Admin/LegalContent/LegalContentEditor";
import UserTrash from "./pages/Admin/Users/UserTrash";
import ComparisonTableEditor from "./pages/Admin/ComparisonTable/ComparisonTableEditor";
import ReferralEngine from "./pages/Admin/Referrals/ReferralEngine";
import PortalUsers from "./pages/Admin/PortalUsers/PortalUsers";
import ConsultationPricing from "./pages/Admin/ConsultationPricing/ConsultationPricing";
import SuperAdminRoute, {
  AdminHomeRedirect,
} from "./components/admin/auth/SuperAdminRoute";
// 🩺 DOCTOR PAGES & GUARDS
import { DoctorAuthProvider } from "./context/DoctorAuthContext";
import ProtectedDoctorRoute from "./components/common/ProtectedDoctorRoute";
import DoctorLayout from "./components/doctor/layout/DoctorLayout";
import DoctorLogin from "./pages/Doctor/Login/DoctorLogin";
import ChangePassword from "./pages/Doctor/ChangePassword/ChangePassword";
import CompleteProfile from "./pages/Doctor/CompleteProfile/CompleteProfile";
import DoctorDashboard from "./pages/Doctor/Dashboard/Dashboard";
import Appointments from "./pages/Doctor/Appointments/Appointments";
import PatientProgress from "./pages/Doctor/Appointments/PatientProgress";
import PatientFeedback from "./pages/Doctor/Appointments/PatientFeedback";
import MyPatients from "./pages/Doctor/MyPatients/MyPatients";
import AvailabilityManager from "./pages/Doctor/AvailabilityManager/AvailabilityManager";
import Notifications from "./pages/Doctor/Notifications/Notifications";
import Settings from "./pages/Doctor/Settings/Settings";
import WhatsAppFloat from "./components/common/WhatsAppFloat";

function App() {
  return (
    <GoogleOAuthProvider clientId={import.meta.env.VITE_GOOGLE_CLIENT_ID}>
    <Router>
      <ScrollToTop />
      <div>
      {/* <div className="pt-16"> */}
      <Routes>
        {/* ============================================ */}
        {/* 👤 CUSTOMER ROUTES */}
        {/* ============================================ */}
        <Route path="/" element={<LandingPage />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/login" element={<Login />} />
        <Route path="/verify-otp" element={<OtpVerification />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-otp" element={<ResetOtp />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/privacy-policy" element={<PrivacyPolicy />} />
        <Route path="/terms-of-use" element={<TermsOfUse />} />
        <Route path="/about" element={<About />} />
        {/* 🔗 customer's private enquiry link (from the email, no login) */}
        <Route path="/support/enquiry/:ticketNo" element={<SupportEnquiry />} />
        <Route
          path="/refer-and-earn"
          element={
            <ProtectedRoute>
              <ReferAndEarnPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/profile-step-1"
          element={
            <ProtectedRoute>
              <ProfileStepOne />
            </ProtectedRoute>
          }
        />
        <Route
          path="/profile-step-2"
          element={
            <ProtectedRoute>
              <ProfileStepTwo />
            </ProtectedRoute>
          }
        />
        <Route path="/home" element={<LandingPage />} />
        <Route path="/book-doctor" element={<BookDoctor />} />
        <Route path="/book-doctor/:id" element={<DoctorDetail />} />
        <Route
          path="/checkout"
          element={
            <ProtectedRoute>
              <Checkout />
            </ProtectedRoute>
          }
        />
        <Route
          path="/checkout/paypal/return"
          element={
            <ProtectedRoute>
              <PaypalReturn />
            </ProtectedRoute>
          }
        />
        <Route
          path="/booking/confirmation/:id"
          element={
            <ProtectedRoute>
              <Confirmation />
            </ProtectedRoute>
          }
        />

        <Route
          path="/my-appointments"
          element={
            <ProtectedRoute>
              <MyAppointments />
            </ProtectedRoute>
          }
        />
        <Route
          path="/my-profile"
          element={
            <ProtectedRoute>
              <MyProfile />
            </ProtectedRoute>
          }
        />

        <Route
          path="/notifications"
          element={
            <ProtectedRoute>
              <CustomerNotifications />
            </ProtectedRoute>
          }
        />

        {/* 👤 My Enquiries — the customer's enquiries, issues and our replies */}
        <Route
          path="/my-enquiries"
          element={
            <ProtectedRoute>
              <MyEnquiries />
            </ProtectedRoute>
          }
        />
        <Route
          path="/my-enquiries/:ticketNo"
          element={
            <ProtectedRoute>
              <MyEnquiryDetail />
            </ProtectedRoute>
          }
        />

        <Route
          path="/my-plans-and-billings"
          element={
            <ProtectedRoute>
              <MyPlansAndBillings />
            </ProtectedRoute>
          }
        />

        <Route
          path="/billing/receipt/:id"
          element={
            <ProtectedRoute>
              <Receipt />
            </ProtectedRoute>
          }
        />

        <Route
          path="/body-profile"
          element={
            <ProtectedRoute>
              <BodyProfileWizard />
            </ProtectedRoute>
          }
        />
        <Route path="/programs/:id/tenure" element={<SelectTenure />} />
        <Route path="/programs/:id/checkout" element={<ProgramCheckout />} />
        <Route path="/programs/:id/success" element={<ProgramSuccess />} />
        <Route
          path="/programs/:id/dashboard"
          element={
            <ProtectedProgramRoute>
              <ProgramDashboard />
            </ProtectedProgramRoute>
          }
        />

        {/* ============================================ */}
        {/* 🔐 ADMIN ROUTES */}
        {/* ============================================ */}
        <Route path="/admin/login" element={<AdminLogin />} />
        <Route
          path="/admin"
          element={
            <ProtectedAdminRoute>
              <AdminLayout />
            </ProtectedAdminRoute>
          }
        >
          {/* 🏠 Super admin → Dashboard, portal admins → Doctor Directory */}
          <Route index element={<AdminHomeRedirect />} />
          {/* 🛡️ SUPER ADMIN ONLY pages are wrapped in <SuperAdminRoute> */}
          <Route
            path="dashboard"
            element={
              <SuperAdminRoute>
                <Dashboard />
              </SuperAdminRoute>
            }
          />
          <Route
            path="analytics/:kind"
            element={
              <SuperAdminRoute>
                <AnalyticsFullView />
              </SuperAdminRoute>
            }
          />
          <Route path="doctors" element={<DoctorDirectory />} />
          <Route path="doctors/new" element={<AddDoctor />} />
          <Route path="doctors/:id/edit" element={<EditDoctor />} />
          <Route path="doctors/:id/feedback" element={<DoctorFeedback />} />
          <Route path="doctors/:id" element={<DoctorProfile />} />
          <Route
            path="financial-reports"
            element={
              <SuperAdminRoute>
                <FinancialReports />
              </SuperAdminRoute>
            }
          />
          <Route path="enquiries" element={<Enquiries />} />
          <Route
            path="enquiries/board"
            element={
              <SuperAdminRoute>
                <EnquiryBoard />
              </SuperAdminRoute>
            }
          />
          <Route
            path="enquiries/settings"
            element={
              <SuperAdminRoute>
                <EnquiryDeskSettings />
              </SuperAdminRoute>
            }
          />
          <Route path="enquiries/:id" element={<EnquiryDetail />} />
          <Route path="messages" element={<Messages />} />
          <Route path="issues" element={<ReportedIssues />} />
          <Route
            path="billing/receipt/:id"
            element={
              <SuperAdminRoute>
                <AdminReceipt />
              </SuperAdminRoute>
            }
          />
          <Route path="videos" element={<ClinicalVideoCMS />} />
          <Route path="trial-videos" element={<FreeTrialVideos />} />
          <Route path="trial-approvals" element={<TrialApprovals />} />
          <Route
            path="habits"
            element={
              <SuperAdminRoute>
                <HabitConfigurator />
              </SuperAdminRoute>
            }
          />
          <Route
            path="body-profile"
            element={
              <SuperAdminRoute>
                <BodyProfileConfigurator />
              </SuperAdminRoute>
            }
          />
          <Route
            path="legal"
            element={
              <SuperAdminRoute>
                <LegalContentEditor />
              </SuperAdminRoute>
            }
          />
          <Route
            path="comparison-table"
            element={
              <SuperAdminRoute>
                <ComparisonTableEditor />
              </SuperAdminRoute>
            }
          />
          <Route path="/admin/referrals" element={<ReferralEngine />} />
          {/* 🆕 Subscription Configurator */}

          <Route
            path="subscriptions"
            element={
              <SuperAdminRoute>
                <SubscriptionConfigurator />
              </SuperAdminRoute>
            }
          />
          <Route
            path="subscriptions/new"
            element={
              <SuperAdminRoute>
                <AddEditPlan />
              </SuperAdminRoute>
            }
          />
          <Route
            path="subscriptions/:id/edit"
            element={
              <SuperAdminRoute>
                <AddEditPlan />
              </SuperAdminRoute>
            }
          />

          {/* 💵 APPOINTMENT PRICING — consultation fee by patient country */}
          <Route
            path="appointment-pricing"
            element={
              <SuperAdminRoute>
                <ConsultationPricing />
              </SuperAdminRoute>
            }
          />

          {/* 🛡️ PORTAL USERS — super admin creates & manages admin accounts */}
          <Route
            path="portal-users"
            element={
              <SuperAdminRoute>
                <PortalUsers />
              </SuperAdminRoute>
            }
          />

          {/* 👥 USERS */}
          <Route path="users" element={<UserDirectory />} />
          <Route
            path="users/trash"
            element={
              <SuperAdminRoute>
                <UserTrash />
              </SuperAdminRoute>
            }
          />
          <Route path="users/:id/edit" element={<EditUser />} />
          <Route path="users/:id" element={<UserProfile />} />

          {/* 🗓️ APPOINTMENTS */}
          <Route path="appointments" element={<AppointmentLog />} />
        </Route>

        {/* ============================================ */}
        {/* 🩺 DOCTOR ROUTES (wrapped in DoctorAuthProvider) */}
        {/* ============================================ */}
        <Route
          path="/doctor/*"
          element={
            <DoctorAuthProvider>
              <Routes>
                {/* 🔓 Public — login */}
                <Route path="login" element={<DoctorLogin />} />

                {/* 🚪 Onboarding gates (no sidebar — full-screen flow) */}
                <Route
                  path="change-password"
                  element={
                    <ProtectedDoctorRoute allowDuringPasswordChange>
                      <ChangePassword />
                    </ProtectedDoctorRoute>
                  }
                />
                <Route
                  path="complete-profile"
                  element={
                    <ProtectedDoctorRoute allowDuringProfileCompletion>
                      <CompleteProfile />
                    </ProtectedDoctorRoute>
                  }
                />
                {/* 🏠 Main app (with sidebar layout) */}
                <Route
                  element={
                    <ProtectedDoctorRoute>
                      <DoctorLayout />
                    </ProtectedDoctorRoute>
                  }
                >
                  <Route path="dashboard" element={<DoctorDashboard />} />
                  <Route path="appointments" element={<Appointments />} />
                  <Route path="appointments/:id/progress" element={<PatientProgress />} />
                  <Route path="appointments/feedback" element={<PatientFeedback />} />
                  <Route path="my-patients" element={<MyPatients />} />
                  <Route
                    path="availability"
                    element={<AvailabilityManager />}
                  />
                  <Route path="notifications" element={<Notifications />} />
                  <Route path="settings" element={<Settings />} />
                </Route>

                {/* 🏁 Defaults */}
                <Route index element={<Navigate to="login" replace />} />
                <Route path="*" element={<Navigate to="login" replace />} />
              </Routes>
            </DoctorAuthProvider>
          }
        />

        {/* ============================================ */}
        {/* 🚫 Catch-all */}
        {/* ============================================ */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {/* 💬 floats over every page */}
      <WhatsAppFloat />
      </div>
    </Router>
    </GoogleOAuthProvider>
  );
}

export default App;
