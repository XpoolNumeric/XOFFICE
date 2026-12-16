
import { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AttendanceProvider } from './context/AttendanceContext';
import { ToastProvider } from './context/ToastContext';
import { ThemeProvider } from './context/ThemeContext';
import RoleProtectedRoute from './components/RoleProtectedRoute';
import Login from './pages/Login';
import OfflineAlert from './components/OfflineAlert';
import NotificationNavigator from './components/NotificationNavigator';
import ScreenSecurityGuard from './components/ScreenSecurityGuard';
import ErrorBoundary from './components/ErrorBoundary';

// Route-level code splitting keeps /login and initial boot bundle lean
const Dashboard = lazy(() => import('./pages/Dashboard'));
const History = lazy(() => import('./pages/History'));
const AdminEmployees = lazy(() => import('./pages/AdminEmployees'));
const AdminPoints = lazy(() => import('./pages/AdminPoints'));
const AdminPointsDeduct = lazy(() => import('./pages/AdminPointsDeduct'));
const AdminPointsHistory = lazy(() => import('./pages/AdminPointsHistory'));
const AdminEmployeeProofs = lazy(() => import('./pages/AdminEmployeeProofs'));
const AdminEmployeeStats = lazy(() => import('./pages/AdminEmployeeStats'));
const AdminAddEmployee = lazy(() => import('./pages/AdminAddEmployee'));
const AdminLeaves = lazy(() => import('./pages/AdminLeaves'));
const AdminExport = lazy(() => import('./pages/AdminExport'));
const Profile = lazy(() => import('./pages/Profile'));
const ManageSkills = lazy(() => import('./pages/ManageSkills'));
const EmployeeLeaves = lazy(() => import('./pages/EmployeeLeaves'));
const AdminEditEmployee = lazy(() => import('./pages/AdminEditEmployee'));
const AttendancePage = lazy(() => import('./pages/attendance/AttendancePage'));
const AdminReports = lazy(() => import('./pages/AdminReports'));
const Expenses = lazy(() => import('./pages/Expenses'));
const AdminExpenses = lazy(() => import('./pages/AdminExpenses'));
const TasksPage = lazy(() => import('./pages/TasksPage'));
const Chat = lazy(() => import('./pages/Chat'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const AdminBroadcast = lazy(() => import('./pages/AdminBroadcast'));
const AdminGpsAttendance = lazy(() => import('./pages/AdminGpsAttendance'));

function RouteLoadingFallback() {
  return (
    <div className="flex h-screen items-center justify-center bg-background">
      <div className="flex flex-col items-center gap-3">
        <div className="w-9 h-9 border-3 border-amber-500 border-t-transparent rounded-full animate-spin" />
        <span className="text-sm font-medium text-muted-foreground">Loading...</span>
      </div>
    </div>
  );
}

function PrivateRoute({ children }) {
  const { user, loading } = useAuth();

  if (loading) return <RouteLoadingFallback />;

  return user ? children : <Navigate to="/login" />;
}

// Dashboard is visible to all authenticated employees
function DashboardRoute() {
  const { user, loading } = useAuth();

  if (loading) return <RouteLoadingFallback />;
  if (!user) return <Navigate to="/login" replace />;

  return <Dashboard />;
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AuthProvider>
          <ToastProvider>
            <OfflineAlert />
            <BrowserRouter>
              <NotificationNavigator />
              <ScreenSecurityGuard />
              <AttendanceProvider>
              <Suspense fallback={<RouteLoadingFallback />}>
              <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/tasks" element={
                <PrivateRoute>
                  <TasksPage />
                </PrivateRoute>
              } />
              <Route path="/chat" element={
                <PrivateRoute>
                  <Chat />
                </PrivateRoute>
              } />
              <Route path="/" element={
                <PrivateRoute>
                  <DashboardRoute />
                </PrivateRoute>
              } />
              <Route path="/history" element={
                <PrivateRoute>
                  <History />
                </PrivateRoute>
              } />
              <Route path="/admin" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <Dashboard />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/broadcast" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AdminBroadcast />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/notifications" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AdminBroadcast />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/reports" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AdminReports />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/employees" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AdminEmployees />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/points" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AdminPoints />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/points/deduct/:employeeId" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AdminPointsDeduct />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/points/history/:employeeId" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AdminPointsHistory />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/employee-proofs" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AdminEmployeeProofs />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/employee-proofs/:employeeId" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <Profile />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/result/:id" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AdminEmployeeStats />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/add-employee" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AdminAddEmployee />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/edit-employee/:id" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AdminEditEmployee />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/leaves" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AdminLeaves />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/export" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AdminExport />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/scanner" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AttendancePage />
                </RoleProtectedRoute>
              } />
              <Route path="/admin/gps-attendance" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AdminGpsAttendance />
                </RoleProtectedRoute>
              } />
              <Route path="/attendance" element={
                <PrivateRoute>
                  <AttendancePage />
                </PrivateRoute>
              } />
              <Route path="/profile" element={
                <PrivateRoute>
                  <Profile />
                </PrivateRoute>
              } />
              <Route path="/profile/skills" element={
                <PrivateRoute>
                  <ManageSkills />
                </PrivateRoute>
              } />
              <Route path="/points-history" element={
                <PrivateRoute>
                  <AdminPointsHistory />
                </PrivateRoute>
              } />
              <Route path="/leaves" element={
                <PrivateRoute>
                  <EmployeeLeaves />
                </PrivateRoute>
              } />
              <Route path="/expenses" element={
                <PrivateRoute>
                  <Expenses />
                </PrivateRoute>
              } />
              <Route path="/admin/expenses" element={
                <RoleProtectedRoute allowedRoles={['admin']}>
                  <AdminExpenses />
                </RoleProtectedRoute>
              } />
              <Route path="/notifications" element={
                <PrivateRoute>
                  <NotificationsPage />
                </PrivateRoute>
              } />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            </Suspense>
            </AttendanceProvider>
          </BrowserRouter>
        </ToastProvider>
      </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
