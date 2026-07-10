import { useAuth } from '../context/AuthContext';
import { useAttendance } from '../context/AttendanceContext';
import {
    LayoutDashboard,
    History,
    LogOut,
    Menu,
    Users,
    Calendar,
    User,
    FileText,
    MessageSquare,
    ShieldCheck,
    AlertTriangle,
    Download,
    HelpCircle,
    X,
    ChevronLeft,
    ChevronRight,
    Search,
    Bell,
    Plus,
    Scan,
    RotateCw
} from 'lucide-react';
import { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { pageInfo } from '../utils/pageInfo';
import './Layout.css';

export default function Layout({ children, fullWidth = false }) {
    const { user, logout } = useAuth();
    const { isWorking, checkOut, showVerification, verificationTimeLeft, verifySession } = useAttendance();

    // Layout states
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
    const [showHelpModal, setShowHelpModal] = useState(false);
    const [notificationsOpen, setNotificationsOpen] = useState(false);
    const [refreshKey, setRefreshKey] = useState(0);
    const [isRefreshing, setIsRefreshing] = useState(false);

    const location = useLocation();
    const navigate = useNavigate();

    const handleRefresh = () => {
        setIsRefreshing(true);
        setRefreshKey(prev => prev + 1);
        setTimeout(() => {
            setIsRefreshing(false);
        }, 800);
    };

    // Theme state (locked to light theme)
    const theme = 'light';

    // Apply theme
    useEffect(() => {
        document.documentElement.classList.remove('dark');
        localStorage.setItem('theme', 'light');
    }, []);

    // Live clock state
    const [currentTime, setCurrentTime] = useState(new Date());
    useEffect(() => {
        const timer = setInterval(() => setCurrentTime(new Date()), 1000);
        return () => clearInterval(timer);
    }, []);

    const handleLogoutClick = () => {
        if (isWorking) {
            setShowLogoutConfirm(true);
        } else {
            logout();
        }
    };

    const confirmLogout = async () => {
        setShowLogoutConfirm(false);
        await checkOut();
        logout();
    };

    const cancelLogout = () => {
        setShowLogoutConfirm(false);
    };

    // Map path to pageInfo keys
    const getPageInfoKey = () => {
        const path = location.pathname;
        if (path === '/') return 'dashboard';
        if (path === '/chat') return 'chat';
        if (path === '/history') return 'history';
        if (path === '/leaves') return 'employeeLeaves';
        if (path === '/profile') return 'profile';
        if (path === '/admin') return 'adminReports';
        if (path === '/admin/employees') return 'adminEmployees';
        if (path === '/admin/add-employee' || path.includes('/admin/edit-employee')) return 'adminAddEmployee';
        if (path.includes('/admin/result')) return 'adminEmployeeStats';
        if (path === '/admin/leaves') return 'employeeLeaves';
        if (path === '/admin/export') return 'adminExport';
        if (path === '/admin/scanner') return 'adminScanner';
        return 'dashboard';
    };

    const infoKey = getPageInfoKey();
    const currentPageInfo = pageInfo[infoKey]?.[user?.role] || pageInfo[infoKey]?.employee;
    const currentPageTitle = currentPageInfo?.title || 'Dashboard';

    // Convert mobile navigation labels to short forms
    const getShortLabel = (label) => {
        if (label === 'Office Chat') return 'Chats';
        if (label === 'All Reports' || label === 'My Reports') return 'Report';
        if (label === 'Leave Requests' || label === 'My Leaves') return 'Leave';
        return label;
    };

    // Define navigation items
    const navItems = [
        { label: 'Dashboard', icon: LayoutDashboard, path: '/' },
        { label: 'Office Chat', icon: MessageSquare, path: '/chat' },
    ];

    if (user?.role === 'admin') {
        navItems.push(
            { label: 'All Reports', icon: FileText, path: '/admin' },
            { label: 'Leave Requests', icon: Calendar, path: '/admin/leaves' },
            { label: 'Attendance Scanner', icon: Scan, path: '/admin/scanner' },
            { label: 'Employees', icon: Users, path: '/admin/employees' },
            { label: 'Export Reports', icon: Download, path: '/admin/export' },
            { label: 'My Profile', icon: User, path: '/profile' }
        );
    } else {
        navItems.push(
            { label: 'My Reports', icon: History, path: '/history' },
            { label: 'My Leaves', icon: Calendar, path: '/leaves' },
            { label: 'My Profile', icon: User, path: '/profile' }
        );
    }

    const HelpModal = () => (
        <div className="modal-backdrop" onClick={() => setShowHelpModal(false)}>
            <div className="modal-sheet" onClick={e => e.stopPropagation()}>
                <div className="modal-header-yellow">
                    <div className="modal-title-wrapper">
                        <HelpCircle className="h-5 w-5" />
                        <h2 className="modal-title">{currentPageInfo?.title || 'Help Guide'}</h2>
                    </div>
                    <button
                        onClick={() => setShowHelpModal(false)}
                        className="modal-close-btn"
                        aria-label="Close guide"
                    >
                        <X className="h-5 w-5" />
                    </button>
                </div>
                <div className="modal-body">
                    {currentPageInfo?.content || <p className="italic">No specific guide available for this page.</p>}
                </div>
                <div className="modal-footer">
                    <button
                        onClick={() => setShowHelpModal(false)}
                        className="btn-modal-primary"
                    >
                        Got it!
                    </button>
                </div>
            </div>
        </div>
    );

    const SidebarContent = () => (
        <>
            <nav className="sidebar-nav">
                {navItems.map((item) => {
                    const Icon = item.icon;
                    const active = location.pathname === item.path;
                    return (
                        <Link
                            key={item.path}
                            to={item.path}
                            onClick={() => setSidebarOpen(false)}
                            className={`sidebar-item ${active ? 'active' : ''}`}
                            title={sidebarCollapsed ? item.label : ''}
                        >
                            <Icon className="sidebar-icon" />
                            <span className="sidebar-label">{item.label}</span>
                            {active && !sidebarCollapsed && <ChevronRight className="active-chevron ml-auto" size={14} />}
                        </Link>
                    );
                })}
            </nav>

            <div className="sidebar-footer">
                <div className="user-badge">
                    <div className="user-avatar">
                        {user?.avatar_url ? (
                            <img src={user.avatar_url} alt="Profile" />
                        ) : (
                            user?.name?.charAt(0) || 'S'
                        )}
                    </div>
                    <div className="user-info">
                        <span className="user-name truncate">{user?.name}</span>
                        <span className="user-role-badge">
                            {user?.role === 'admin' ? 'SUPER_ADMIN' : 'STAFF'}
                        </span>
                    </div>
                </div>

                <button
                    onClick={handleLogoutClick}
                    className="btn-sidebar-logout"
                    title={sidebarCollapsed ? 'Logout Securely' : ''}
                >
                    <LogOut className="logout-icon" size={16} />
                    <span className="sidebar-label">Logout Securely</span>
                </button>
            </div>
        </>
    );

    // Desktop Header Topbar
    const Topbar = () => {
        const days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
        const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
        const now = new Date();
        const formattedDate = `${days[now.getDay()]}, ${now.getDate()} ${months[now.getMonth()]}`;
        const currentPageTitle = currentPageInfo?.title || 'Dashboard';

        return (
            <header className="topbar-container">
                <div className="topbar-left">
                    <button
                        onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
                        className="mobile-hamburger"
                        title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
                    >
                        <Menu className="h-5 w-5" />
                    </button>

                    <div className="topbar-brand">
                        {user?.avatar_url ? (
                            <img src={user.avatar_url} alt="Profile" className="header-logo object-cover" />
                        ) : (
                            <div className="header-logo flex items-center justify-center bg-amber-500 text-white font-bold rounded-full border border-amber-600" style={{ fontSize: '0.875rem' }}>
                                {user?.name?.charAt(0) || 'U'}
                            </div>
                        )}
                        <div className="brand-text">
                            <span className="brand-title">Xpool STAFF</span>
                            <span className="brand-subtitle">STAFF PANEL</span>
                        </div>
                    </div>
                </div>

                <div className="topbar-center">
                    <h2 className="topbar-page-title">{currentPageTitle}</h2>
                </div>

                <div className="topbar-right">
                    <button 
                        onClick={handleRefresh} 
                        className={`refresh-btn ${isRefreshing ? 'spinning' : ''}`}
                        title="Refresh Page"
                    >
                        <RotateCw className="h-4 w-4" />
                    </button>
                    <div className="status-pill live">
                        <span className="status-dot"></span>
                        SYSTEM LIVE
                    </div>
                    <div className="date-pill">
                        {formattedDate}
                    </div>
                </div>
            </header>
        );
    };

    // App Mode: Fixed Layout (for Chat)
    if (fullWidth) {
        return (
            <div className="layout-container flex flex-col overflow-hidden relative" style={{ height: '100dvh' }}>
                {/* Layered Floating Glowing Blobs */}
                <div className="absolute top-[10%] left-[20%] w-[350px] h-[350px] rounded-full bg-yellow-400 opacity-15 blur-[120px] pointer-events-none animate-pulse-slow z-0"></div>
                <div className="absolute bottom-[20%] right-[15%] w-[450px] h-[450px] rounded-full bg-amber-300 opacity-20 blur-[150px] pointer-events-none animate-pulse-slow z-0"></div>

                {showHelpModal && <HelpModal />}

                {/* Session Timeout Dialog */}
                {showVerification && (
                    <div className="modal-backdrop">
                        <div className="verification-card">
                            <div className="flex justify-center mb-4">
                                <div className="p-3 bg-amber-100 rounded-full">
                                    <ShieldCheck className="h-8 w-8 text-yellow-600" />
                                </div>
                            </div>

                            <h2 className="text-xl font-bold text-center mb-2">Security Verification</h2>
                            <p className="text-sm text-center text-muted-foreground mb-6">Please verify you are still working to continue your session.</p>

                            <div className="timer-box">
                                <div className="timer-digits">
                                    {Math.floor(verificationTimeLeft / 60)}:{(verificationTimeLeft % 60).toString().padStart(2, '0')}
                                </div>
                                <span className="timer-label">Auto-checkout due</span>
                            </div>

                            <p className="flex items-center justify-center text-xs text-amber-600 bg-amber-50 p-3 rounded-lg mb-6 border border-amber-100">
                                <AlertTriangle className="h-4 w-4 inline mr-2 shrink-0" />
                                Session will stop automatically if not verified.
                            </p>

                            <button
                                onClick={verifySession}
                                className="btn-verify"
                            >
                                I am still working
                            </button>
                        </div>
                    </div>
                )}

                <Topbar />

                <div className="flex flex-1 min-h-0 overflow-hidden relative">
                    {/* Permanent Sidebar for Desktop */}
                    <aside className={`sidebar-container ${sidebarCollapsed ? 'collapsed' : ''}`}>
                        <SidebarContent />
                    </aside>

                    {/* Main panel */}
                    <div className="flex-1 flex flex-col min-h-0 w-full min-w-0 relative">
                        {/* Mobile Header */}
                        <header className="mobile-header md:hidden">
                            <button onClick={() => setSidebarOpen(true)} className="mobile-hamburger">
                                <Menu className="h-5 w-5" />
                            </button>
                            <span className="mobile-page-title">{currentPageTitle}</span>
                            <div className="mobile-header-right">
                                <button 
                                    onClick={handleRefresh} 
                                    className={`mobile-refresh-btn ${isRefreshing ? 'spinning' : ''}`}
                                    title="Refresh"
                                >
                                    <RotateCw size={16} />
                                </button>
                                {user?.avatar_url ? (
                                    <img src={user.avatar_url} alt="Profile" className="mobile-header-avatar" />
                                ) : (
                                    <div className="mobile-header-avatar-fallback">
                                        {user?.name?.charAt(0) || 'U'}
                                    </div>
                                )}
                            </div>
                        </header>

                        {/* Mobile drawer */}
                        {sidebarOpen && (
                            <div className="modal-backdrop mobile-drawer-backdrop md:hidden" onClick={() => setSidebarOpen(false)}>
                                <div className="mobile-drawer-sheet" onClick={e => e.stopPropagation()}>
                                    <div className="flex justify-between items-center mb-6 shrink-0">
                                        <span className="font-bold text-lg">Menu</span>
                                        <button onClick={() => setSidebarOpen(false)} className="modal-close-btn text-foreground">
                                            <X size={16} />
                                        </button>
                                    </div>
                                    <div className="flex-1 overflow-y-auto">
                                        {navItems.map((item) => {
                                            const Icon = item.icon;
                                            const active = location.pathname === item.path;
                                            return (
                                                <Link
                                                    key={item.path}
                                                    to={item.path}
                                                    onClick={() => setSidebarOpen(false)}
                                                    className={`sidebar-item ${active ? 'active' : ''}`}
                                                    style={{ marginBottom: '0.25rem' }}
                                                >
                                                    <Icon className="sidebar-icon" />
                                                    <span>{item.label}</span>
                                                </Link>
                                            );
                                        })}
                                        <button
                                            onClick={handleLogoutClick}
                                            className="sidebar-item logout"
                                            style={{ width: '100%', marginTop: '1rem', background: 'transparent' }}
                                        >
                                            <LogOut className="sidebar-icon" />
                                            <span>Sign Out</span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}

                        <main className="flex-1 flex flex-col overflow-hidden">
                            <div key={refreshKey} className="flex-1 flex flex-col overflow-hidden">
                                {children}
                            </div>
                        </main>

                        {/* Mobile Bottom Navigation */}
                        <nav className="bottom-nav-mobile">
                            {navItems.slice(0, 4).map((item) => {
                                const Icon = item.icon;
                                const active = location.pathname === item.path;
                                return (
                                    <Link
                                        key={item.path}
                                        to={item.path}
                                        className={`mobile-nav-link ${active ? 'active' : ''}`}
                                    >
                                        <Icon className="mobile-nav-icon" />
                                        <span>{getShortLabel(item.label)}</span>
                                    </Link>
                                );
                            })}
                        </nav>
                    </div>
                </div>

                {/* Logout Confirm Modal */}
                {showLogoutConfirm && (
                    <div className="modal-backdrop">
                        <div className="verification-card text-center">
                            <div className="mx-auto w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mb-6">
                                <AlertTriangle className="h-8 w-8 text-red-600" />
                            </div>
                            <h2 className="text-xl font-bold mb-2">End Session?</h2>
                            <p className="text-sm text-muted-foreground mb-8">You are currently clocked in. Signing out will end your session and check you out.</p>
                            <div className="flex gap-4">
                                <button onClick={cancelLogout} className="flex-1 py-2.5 bg-muted hover:bg-border text-foreground font-semibold rounded-xl transition-colors">Cancel</button>
                                <button onClick={confirmLogout} className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white font-semibold rounded-xl transition-colors">Sign Out</button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        );
    }

    // Default Mode (Dashboard, Profile, history, etc.)
    return (
        <div className="layout-container flex flex-col overflow-hidden relative" style={{ height: '100dvh' }}>
            {/* Layered Floating Glowing Blobs */}
            <div className="absolute top-[10%] left-[20%] w-[350px] h-[350px] rounded-full bg-yellow-400 opacity-15 blur-[120px] pointer-events-none animate-pulse-slow z-0"></div>
            <div className="absolute bottom-[20%] right-[15%] w-[450px] h-[450px] rounded-full bg-amber-300 opacity-20 blur-[150px] pointer-events-none animate-pulse-slow z-0"></div>

            {showHelpModal && <HelpModal />}

            {showVerification && (
                <div className="modal-backdrop">
                    <div className="verification-card">
                        <div className="flex justify-center mb-4">
                            <div className="p-3 bg-amber-100 rounded-full">
                                <ShieldCheck className="h-8 w-8 text-yellow-600" />
                            </div>
                        </div>

                        <h2 className="text-xl font-bold text-center mb-2">Security Verification</h2>
                        <p className="text-sm text-center text-muted-foreground mb-6">Please verify you are still working to continue your session.</p>

                        <div className="timer-box">
                            <div className="timer-digits">
                                {Math.floor(verificationTimeLeft / 60)}:{(verificationTimeLeft % 60).toString().padStart(2, '0')}
                            </div>
                            <span className="timer-label">Auto-checkout due</span>
                        </div>

                        <p className="flex items-center justify-center text-xs text-amber-600 bg-amber-50 p-3 rounded-lg mb-6 border border-amber-100">
                            <AlertTriangle className="h-4 w-4 inline mr-2 shrink-0" />
                            Session will stop automatically if not verified.
                        </p>

                        <button
                            onClick={verifySession}
                            className="btn-verify"
                        >
                            I am still working
                        </button>
                    </div>
                </div>
            )}

            {/* Topbar spans full width across the very top */}
            <Topbar />

            <div className="flex flex-1 min-h-0 overflow-hidden relative">
                {/* Desktop Sidebar */}
                <aside className={`sidebar-container ${sidebarCollapsed ? 'collapsed' : ''}`}>
                    <SidebarContent />
                </aside>

                {/* Main view content */}
                <div className="flex-1 flex flex-col min-h-0 w-full min-w-0 relative">
                    {/* Mobile Header */}
                    <header className="mobile-header md:hidden">
                        <button onClick={() => setSidebarOpen(true)} className="mobile-hamburger">
                            <Menu className="h-5 w-5" />
                        </button>
                        <span className="mobile-page-title">{currentPageTitle}</span>
                        <div className="mobile-header-right">
                            <button 
                                onClick={handleRefresh} 
                                className={`mobile-refresh-btn ${isRefreshing ? 'spinning' : ''}`}
                                title="Refresh"
                            >
                                <RotateCw size={16} />
                            </button>
                            {user?.avatar_url ? (
                                <img src={user.avatar_url} alt="Profile" className="mobile-header-avatar" />
                            ) : (
                                <div className="mobile-header-avatar-fallback">
                                    {user?.name?.charAt(0) || 'U'}
                                </div>
                            )}
                        </div>
                    </header>

                    {/* Mobile Hamburger menu */}
                    {sidebarOpen && (
                        <div className="modal-backdrop mobile-drawer-backdrop md:hidden" onClick={() => setSidebarOpen(false)}>
                            <div className="mobile-drawer-sheet" onClick={e => e.stopPropagation()}>
                                <div className="flex justify-between items-center mb-6 shrink-0">
                                    <span className="font-bold text-lg">Menu</span>
                                    <button onClick={() => setSidebarOpen(false)} className="modal-close-btn text-foreground">
                                        <X size={16} />
                                    </button>
                                </div>
                                <div className="flex-1 overflow-y-auto">
                                    {navItems.map((item) => (
                                        <Link
                                            key={item.path}
                                            to={item.path}
                                            onClick={() => setSidebarOpen(false)}
                                            className={`sidebar-item ${location.pathname === item.path ? 'active' : ''}`}
                                            style={{ marginBottom: '0.25rem' }}
                                        >
                                            <item.icon className="sidebar-icon" />
                                            <span>{item.label}</span>
                                        </Link>
                                    ))}
                                    <button
                                        onClick={handleLogoutClick}
                                        className="sidebar-item logout"
                                        style={{ width: '100%', marginTop: '1rem', background: 'transparent' }}
                                    >
                                        <LogOut className="sidebar-icon" />
                                        <span>Sign Out</span>
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Main Content Area */}
                    <main className="flex-1 overflow-y-auto p-6 md:p-8 bg-background">
                        <div key={refreshKey} className="animate-slide-up" style={{ maxWidth: '1400px', margin: '0 auto', paddingBottom: '4rem' }}>
                            {children}
                        </div>
                    </main>

                    {/* Mobile Bottom Navigation */}
                    <nav className="bottom-nav-mobile">
                        {navItems.slice(0, 4).map((item) => {
                            const Icon = item.icon;
                            const active = location.pathname === item.path;
                            return (
                                <Link
                                    key={item.path}
                                    to={item.path}
                                    className={`mobile-nav-link ${active ? 'active' : ''}`}
                                >
                                    <Icon className="mobile-nav-icon" />
                                    <span>{getShortLabel(item.label)}</span>
                                </Link>
                            );
                        })}
                    </nav>
                </div>
            </div>

            {/* Logout Confirm Modal */}
            {showLogoutConfirm && (
                <div className="modal-backdrop">
                    <div className="verification-card text-center">
                        <div className="mx-auto w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mb-6">
                            <AlertTriangle className="h-8 w-8 text-red-600" />
                        </div>
                        <h2 className="text-xl font-bold mb-2">End Session?</h2>
                        <p className="text-sm text-muted-foreground mb-8">You are currently clocked in. Signing out will end your session and check you out.</p>
                        <div className="flex gap-4">
                            <button onClick={cancelLogout} className="flex-1 py-2.5 bg-muted hover:bg-border text-foreground font-semibold rounded-xl transition-colors">Cancel</button>
                            <button onClick={confirmLogout} className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white font-semibold rounded-xl transition-colors">Sign Out</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
