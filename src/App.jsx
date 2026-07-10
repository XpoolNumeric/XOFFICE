
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AttendanceProvider } from './context/AttendanceContext';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import History from './pages/History';
import AdminDashboard from './pages/AdminDashboard';
import AdminEmployees from './pages/AdminEmployees';
import AdminEmployeeStats from './pages/AdminEmployeeStats';
import AdminAddEmployee from './pages/AdminAddEmployee';
import AdminLeaves from './pages/AdminLeaves';
import AdminExport from './pages/AdminExport';
import Profile from './pages/Profile';
import EmployeeLeaves from './pages/EmployeeLeaves';
import AdminEditEmployee from './pages/AdminEditEmployee';
import OfflineAlert from './components/OfflineAlert';
import AdminAttendanceScanner from './pages/AdminAttendanceScanner';

import Chat from './pages/Chat';

function PrivateRoute({ children }) {
  const { user, loading } = useAuth();

  if (loading) return <div className="flex h-screen items-center justify-center">Loading...</div>;

  return user ? children : <Navigate to="/login" />;
}

function App() {
  return (
    <AuthProvider>
      <OfflineAlert />
      <BrowserRouter>
        <AttendanceProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/chat" element={
              <PrivateRoute>
                <Chat />
              </PrivateRoute>
            } />
            <Route path="/" element={
              <PrivateRoute>
                <Dashboard />
              </PrivateRoute>
            } />
            <Route path="/history" element={
              <PrivateRoute>
                <History />
              </PrivateRoute>
            } />
            <Route path="/admin" element={
              <PrivateRoute>
                <AdminDashboard />
              </PrivateRoute>
            } />
            <Route path="/admin/employees" element={
              <PrivateRoute>
                <AdminEmployees />
              </PrivateRoute>
            } />
            <Route path="/admin/result/:id" element={
              <PrivateRoute>
                <AdminEmployeeStats />
              </PrivateRoute>
            } />
            <Route path="/admin/add-employee" element={
              <PrivateRoute>
                <AdminAddEmployee />
              </PrivateRoute>
            } />
            <Route path="/admin/edit-employee/:id" element={
              <PrivateRoute>
                <AdminEditEmployee />
              </PrivateRoute>
            } />
            <Route path="/admin/leaves" element={
              <PrivateRoute>
                <AdminLeaves />
              </PrivateRoute>
            } />
            <Route path="/admin/export" element={
              <PrivateRoute>
                <AdminExport />
              </PrivateRoute>
            } />
            <Route path="/admin/scanner" element={
              <PrivateRoute>
                <AdminAttendanceScanner />
              </PrivateRoute>
            } />
            <Route path="/profile" element={
              <PrivateRoute>
                <Profile />
              </PrivateRoute>
            } />
            <Route path="/leaves" element={
              <PrivateRoute>
                <EmployeeLeaves />
              </PrivateRoute>
            } />
          </Routes>
        </AttendanceProvider>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
