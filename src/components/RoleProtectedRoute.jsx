import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ShieldAlert } from 'lucide-react';

export default function RoleProtectedRoute({ children, allowedRoles = ['admin'] }) {
    const { user, loading } = useAuth();

    if (loading) {
        return (
            <div className="flex h-screen items-center justify-center bg-background">
                <div className="flex flex-col items-center gap-3">
                    <div className="w-10 h-10 border-3 border-amber-500 border-t-transparent rounded-full animate-spin"></div>
                    <span className="text-sm font-medium text-muted-foreground">Verifying permissions...</span>
                </div>
            </div>
        );
    }

    if (!user) {
        return <Navigate to="/login" replace />;
    }

    const userRole = user.role?.toLowerCase();
    const isAllowed = allowedRoles.some(role => role.toLowerCase() === userRole);

    if (!isAllowed) {
        return (
            <div className="flex h-screen items-center justify-center p-6 bg-background">
                <div className="glass-card text-center max-w-md p-8 border border-red-200/50 shadow-xl rounded-2xl">
                    <div className="w-16 h-16 rounded-2xl bg-red-500/10 text-red-500 flex items-center justify-center mx-auto mb-4 border border-red-500/20">
                        <ShieldAlert size={32} />
                    </div>
                    <h2 className="text-xl font-bold text-foreground mb-2">Access Denied</h2>
                    <p className="text-sm text-muted-foreground mb-6">
                        You do not have administrative privileges to access this area. If you believe this is an error, please contact your administrator.
                    </p>
                    <a
                        href="/"
                        className="inline-flex items-center justify-center px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-black font-semibold rounded-xl transition-all shadow-md hover:shadow-lg text-sm"
                    >
                        Back to Employee Dashboard
                    </a>
                </div>
            </div>
        );
    }

    return children;
}
