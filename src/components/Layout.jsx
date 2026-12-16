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
    MessageSquare,
    ShieldCheck,
    AlertTriangle,
    Download,
    HelpCircle,
    X,
    ChevronRight,
    Bell,
    Scan,
    RotateCw,
    CheckCircle2,
    Clock,
    CheckCheck,
    Receipt,
    ListTodo,
    Home,
    Megaphone,
    MessageCircle,
    MapPin,
    Award
} from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { pageInfo } from '../utils/pageInfo';
import ConfirmModal from './ConfirmModal';
import NotificationBanner from './NotificationBanner';
import { ThemeToggleButton, ThemeModeSegmented } from './ThemeSwitcher';
import { supabase } from '../lib/supabase';
import { hasDashboardAccess, subscribeToPermissionChanges, syncPermissionsFromSupabase } from '../services/permissionService';
import {
    fetchNotifications,
    markNotificationAsRead,
    markAllNotificationsAsRead,
    subscribeToUserNotifications,
    getNotificationTargetRoute,
    NOTIFICATION_TYPES
} from '../services/notificationService';
import { isNetworkPaused, logUnexpectedWarn, onNetworkRecovered } from '../utils/networkGuard';
import { initLocalNotifications, triggerLocalNotification } from '../services/localNotificationService';
import './Layout.css';

export default function Layout({ children, fullWidth = false, hideBottomNav = false }) {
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
    const notifRef = useRef(null);
    const mobileNotifRef = useRef(null);

    // Close notification dropdown when user clicks or taps outside
    useEffect(() => {
        if (!notificationsOpen) return;

        const handleClickOutside = (event) => {
            const desktopEl = notifRef.current;
            const mobileEl = mobileNotifRef.current;

            const isInsideDesktop = desktopEl && desktopEl.contains(event.target);
            const isInsideMobile = mobileEl && mobileEl.contains(event.target);

            if (!isInsideDesktop && !isInsideMobile) {
                setNotificationsOpen(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('touchstart', handleClickOutside);

        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('touchstart', handleClickOutside);
        };
    }, [notificationsOpen]);

    // Theme state is managed globally by ThemeProvider (supports light and dark modes)

    // Date header state: updates only when the calendar day changes (avoids 1s full-layout re-renders)
    const [currentTime, setCurrentTime] = useState(() => new Date());
    useEffect(() => {
        const updateIfDayChanged = () => {
            if (typeof document !== 'undefined' && document.hidden) return;
            const now = new Date();
            setCurrentTime((prev) => (prev.toDateString() === now.toDateString() ? prev : now));
        };

        const timer = setInterval(updateIfDayChanged, 60000);
        document.addEventListener('visibilitychange', updateIfDayChanged);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', updateIfDayChanged);
        };
    }, []);

    // Real Notification State backed by Supabase
    const [notifications, setNotifications] = useState([]);
    const [unreadCount, setUnreadCount] = useState(0);
    const location = useLocation();
    const navigate = useNavigate();

    // Load real notifications from Supabase and subscribe to Realtime updates
    useEffect(() => {
        if (!user?.id) return;

        let isMounted = true;

        const loadRealNotifications = async () => {
            if (isNetworkPaused()) return;
            try {
                const items = await fetchNotifications(user.id, { limit: 30 });
                if (isMounted) {
                    setNotifications(items || []);
                    setUnreadCount((items || []).filter(n => !n.is_read).length);
                }
            } catch (err) {
                logUnexpectedWarn('Failed to load notifications from database:', err);
            }
        };

        loadRealNotifications();

        // Initialize Native Local Notification System
        initLocalNotifications((screen) => {
            if (screen) navigate(screen);
        });

        // Subscribe to Supabase Realtime for instant in-app alerts
        const unsubscribe = subscribeToUserNotifications(user.id, (newNotif) => {
            if (!isMounted) return;
            setNotifications(prev => {
                if (prev.some(n => n.id === newNotif.id)) return prev;
                return [newNotif, ...prev];
            });
            setUnreadCount(prev => prev + 1);

            const notifChannelId = newNotif?.data?.channelId || newNotif?.data?.channel_id;
            const viewingSameChat =
                typeof window !== 'undefined' &&
                window.location.pathname === '/chat' &&
                notifChannelId &&
                window.__xofficeActiveChatChannel === notifChannelId;

            if (!viewingSameChat) {
                window.dispatchEvent(new CustomEvent('xoffice:push-notification', {
                    detail: {
                        id: newNotif.id,
                        title: newNotif.title,
                        body: newNotif.message,
                        data: newNotif.data || {},
                        fromRealtime: true
                    }
                }));

                // Pop native Android notification banner with sound & vibration
                triggerLocalNotification({
                    title: newNotif.title,
                    body: newNotif.message,
                    data: newNotif.data || {},
                    id: newNotif.id
                });
            }
        });

        // Listen for foreground push notification event to refresh immediately
        const handleCustomPush = (ev) => {
            if (ev?.detail?.fromRealtime) return;
            loadRealNotifications();
        };
        const handleNotifsRead = () => {
            setUnreadCount(0);
            setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
        };
        const unsubRecover = onNetworkRecovered(() => {
            if (isMounted) loadRealNotifications();
        });
        window.addEventListener('xoffice:push-notification', handleCustomPush);
        window.addEventListener('xoffice:notifications-read', handleNotifsRead);

        return () => {
            isMounted = false;
            unsubscribe();
            unsubRecover();
            window.removeEventListener('xoffice:push-notification', handleCustomPush);
            window.removeEventListener('xoffice:notifications-read', handleNotifsRead);
        };
    }, [user?.id, refreshKey]);

    const markAllNotificationsRead = async () => {
        setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
        setUnreadCount(0);
        if (user?.id) {
            await markAllNotificationsAsRead(user.id);
        }
    };

    const handleNotificationClick = async (notif) => {
        if (!notif) return;
        setNotifications(prev =>
            prev.map(n => n.id === notif.id ? { ...n, is_read: true } : n)
        );
        setUnreadCount(prev => Math.max(0, prev - 1));

        if (notif.id && !notif.is_read) {
            markNotificationAsRead(notif.id);
        }

        setNotificationsOpen(false);

        const targetRoute = getNotificationTargetRoute(notif, user?.role);
        if (targetRoute && targetRoute !== location.pathname) {
            navigate(targetRoute);
        }
    };

    const formatNotificationTime = (dateStr) => {
        if (!dateStr) return '';
        try {
            const date = new Date(dateStr);
            const now = new Date();
            const diffMs = now.getTime() - date.getTime();
            const diffSecs = Math.floor(diffMs / 1000);
            const diffMins = Math.floor(diffSecs / 60);
            const diffHours = Math.floor(diffMins / 60);
            const diffDays = Math.floor(diffHours / 24);

            if (diffSecs < 60) return 'Just now';
            if (diffMins < 60) return `${diffMins}m ago`;
            if (diffHours < 24) return `${diffHours}h ago`;
            if (diffDays === 1) return 'Yesterday';
            if (diffDays < 7) return `${diffDays}d ago`;
            return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
        } catch {
            return '';
        }
    };

    const renderNotificationIcon = (type) => {
        switch (type) {
            case NOTIFICATION_TYPES.TASK:
                return <ListTodo size={15} />;
            case NOTIFICATION_TYPES.LEAVE:
                return <Calendar size={15} />;
            case NOTIFICATION_TYPES.CHAT:
                return <MessageCircle size={15} />;
            case NOTIFICATION_TYPES.ATTENDANCE:
                return <Clock size={15} />;
            case NOTIFICATION_TYPES.WORK_FROM_HOME:
                return <Home size={15} />;
            case NOTIFICATION_TYPES.EXPENSE:
                return <Receipt size={15} />;
            case NOTIFICATION_TYPES.ANNOUNCEMENT:
                return <Megaphone size={15} />;
            case NOTIFICATION_TYPES.POINTS:
                return <Award size={15} />;
            case NOTIFICATION_TYPES.SYSTEM:
            default:
                return <Bell size={15} />;
        }
    };

    const getNotificationIconClass = (type) => {
        switch (type) {
            case NOTIFICATION_TYPES.ATTENDANCE:
            case NOTIFICATION_TYPES.ANNOUNCEMENT:
                return 'success';
            case NOTIFICATION_TYPES.LEAVE:
            case NOTIFICATION_TYPES.EXPENSE:
            case NOTIFICATION_TYPES.POINTS:
                return 'warning';
            default:
                return 'info';
        }
    };

    const handleRefresh = () => {
        setIsRefreshing(true);
        setRefreshKey(prev => prev + 1);
        setTimeout(() => {
            setIsRefreshing(false);
        }, 800);
    };

    const handleLogoutClick = () => {
        setShowLogoutConfirm(true);
    };

    const confirmLogout = async () => {
        setShowLogoutConfirm(false);
        if (isWorking) {
            try {
                await checkOut();
            } catch (err) {
                console.error('Error during checkout on logout:', err);
            }
        }
        logout();
    };

    const cancelLogout = () => {
        setShowLogoutConfirm(false);
    };

    // Map path to pageInfo keys
    const getPageInfoKey = () => {
        const path = location.pathname;
        if (path === '/') return 'dashboard';
        if (path === '/tasks') return 'tasks';
        if (path === '/chat') return 'chat';
        if (path === '/expenses') return 'expenses';
        if (path === '/history') return 'history';
        if (path === '/leaves') return 'employeeLeaves';
        if (path.startsWith('/profile')) return 'profile';
        if (path === '/points-history') return 'pointsHistory';
        if (path === '/admin') return 'dashboard';
        if (path === '/admin/broadcast' || path === '/admin/notifications') return 'adminBroadcast';
        if (path === '/admin/expenses') return 'adminExpenses';
        if (path === '/admin/reports') return 'adminReports';
        if (path === '/admin/employees') return 'adminEmployees';
        if (path.startsWith('/admin/employee-proofs')) return 'adminEmployeeProofs';
        if (path.startsWith('/admin/points')) return 'adminPoints';
        if (path === '/admin/add-employee' || path.includes('/admin/edit-employee')) return 'adminAddEmployee';
        if (path.includes('/admin/result')) return 'adminEmployeeStats';
        if (path === '/admin/leaves') return 'employeeLeaves';
        if (path === '/admin/export') return 'adminExport';
        if (path === '/admin/gps-attendance') return 'adminScanner';
        if (path === '/admin/scanner' || path === '/attendance') return 'adminScanner';
        return 'dashboard';
    };

    const infoKey = getPageInfoKey();
    const currentPageInfo = pageInfo[infoKey]?.[user?.role] || pageInfo[infoKey]?.employee;
    const currentPageTitle = currentPageInfo?.title || 'Dashboard';

    const isItemActive = (itemPath) => {
        if (itemPath === '/') {
            return location.pathname === '/' || location.pathname === '/admin';
        }
        if (itemPath === '/admin/employee-proofs') {
            return location.pathname === '/admin/employee-proofs' || location.pathname.startsWith('/admin/employee-proofs/');
        }
        if (itemPath === '/admin/points') {
            return location.pathname === '/admin/points' || location.pathname.startsWith('/admin/points/');
        }
        return location.pathname === itemPath;
    };

    const getShortLabel = (label) => {
        if (label === 'Announcement Center' || label === 'Announcements') return 'Announce';
        if (label === 'Office Chat') return 'Chats';
        if (label === 'Expense Manager' || label === 'Expenses') return 'Expenses';
        if (label === 'Admin Dashboard' || label === 'Dashboard') return 'Dashboard';
        if (label === 'My Attendance') return 'Reports';
        if (label === 'Leave Requests' || label === 'My Leaves') return 'Leaves';
        if (label === 'Attendance Scanner' || label === 'Attendance') return 'Scanner';
        if (label === 'Daily Tasks' || label === 'Tasks') return 'Tasks';
        if (label === 'Employees Proof') return 'Proofs';
        if (label === 'Discipline Points') return 'Points';
        return label;
    };

    // Navigation items tailored strictly by user role
    const isAdmin = user?.role === 'admin';

    const navItems = isAdmin
        ? [
            { label: 'Dashboard', icon: LayoutDashboard, path: '/' },
            { label: 'Announcement Center', icon: Megaphone, path: '/admin/broadcast' },
            { label: 'Tasks', icon: ListTodo, path: '/tasks' },
            { label: 'Office Chat', icon: MessageCircle, path: '/chat' },
            { label: 'Expense Manager', icon: Receipt, path: '/admin/expenses' },
            { label: 'Leave Requests', icon: Calendar, path: '/admin/leaves' },
            { label: 'Employees', icon: Users, path: '/admin/employees' },
            { label: 'Employees Proof', icon: ShieldCheck, path: '/admin/employee-proofs' },
            { label: 'Discipline Points', icon: Award, path: '/admin/points' },
            { label: 'Attendance Scanner', icon: Scan, path: '/admin/scanner' },
            { label: 'GPS Geofence', icon: MapPin, path: '/admin/gps-attendance' },
            { label: 'Export Reports', icon: Download, path: '/admin/export' },
            { label: 'My Profile', icon: User, path: '/profile' },
        ]
        : [
            { label: 'Dashboard', icon: LayoutDashboard, path: '/' },
            { label: 'Tasks', icon: ListTodo, path: '/tasks' },
            { label: 'Office Chat', icon: MessageCircle, path: '/chat' },
            { label: 'Attendance', icon: Scan, path: '/attendance' },
            { label: 'Expenses', icon: Receipt, path: '/expenses' },
            { label: 'My Attendance', icon: History, path: '/history' },
            { label: 'My Leaves', icon: Calendar, path: '/leaves' },
            { label: 'My Profile', icon: User, path: '/profile' },
        ];

    const renderHelpModal = () => (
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

    const renderNotificationDropdown = () => (
        <div className="notifications-dropdown" onClick={(e) => e.stopPropagation()}>
            <div className="notifications-header">
                <h4 className="notifications-title">
                    <Bell size={16} className="text-amber-500" />
                    Notifications
                </h4>
                {unreadCount > 0 && (
                    <button onClick={markAllNotificationsRead} className="notifications-mark-read">
                        <CheckCheck size={14} className="inline mr-1" />
                        Mark all read
                    </button>
                )}
            </div>
            <div className="notifications-body">
                {notifications.length === 0 ? (
                    <div className="notifications-empty" style={{ textAlign: 'center', padding: '2.5rem 1rem', color: 'var(--muted-foreground)', fontSize: '0.85rem' }}>
                        No notifications yet
                    </div>
                ) : (
                    notifications.map((notif) => {
                        const isUnread = !notif.is_read;
                        return (
                            <div
                                key={notif.id}
                                className={`notification-row ${isUnread ? 'unread' : ''}`}
                                onClick={() => handleNotificationClick(notif)}
                            >
                                <div className={`notification-icon-box ${getNotificationIconClass(notif.type)}`}>
                                    {renderNotificationIcon(notif.type)}
                                </div>
                                <div className="notification-text-box">
                                    <p className="notification-heading">{notif.title}</p>
                                    <p className="notification-subtext">{notif.message}</p>
                                    <span className="notification-time">{formatNotificationTime(notif.created_at)}</span>
                                </div>
                                {isUnread && (
                                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#eab308', marginLeft: 'auto', alignSelf: 'center', flexShrink: 0 }} />
                                )}
                            </div>
                        );
                    })
                )}
            </div>
        </div>
    );

    const renderSidebarContent = () => (
        <>
            <nav className="sidebar-nav">
                {navItems.map((item) => {
                    const Icon = item.icon;
                    const active = isItemActive(item.path);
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
                    <div className="user-badge-left">
                        <div className={`user-avatar ${user?.avatar_url ? 'has-avatar' : ''}`}>
                            {user?.avatar_url ? (
                                <img src={user.avatar_url} alt="Profile" className="user-avatar-img" />
                            ) : (
                                user?.name?.charAt(0) || 'S'
                            )}
                        </div>
                        {!sidebarCollapsed && (
                            <div className="user-info">
                                <span className="user-name truncate">{user?.name}</span>
                                <span className="user-role-badge">
                                    {isAdmin ? 'ADMINISTRATOR' : 'STAFF'}
                                </span>
                            </div>
                        )}
                    </div>

                    <button
                        onClick={handleLogoutClick}
                        className="btn-sidebar-user-logout"
                        title="Sign Out"
                    >
                        <LogOut size={16} />
                    </button>
                </div>
            </div>
        </>
    );

    // Desktop Header Topbar
    const renderTopbar = () => {
        const days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
        const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
        const now = currentTime;
        const formattedDate = `${days[now.getDay()]}, ${now.getDate()} ${months[now.getMonth()]}`;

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
                            <span className="brand-title">Xpool OFFICE</span>
                            <span className="brand-subtitle">{isAdmin ? 'ADMIN CONSOLE' : 'STAFF WORKSPACE'}</span>
                        </div>
                    </div>
                </div>

                <div className="topbar-center">
                    <h2 className="topbar-page-title">{currentPageTitle}</h2>
                </div>

                <div className="topbar-right">
                    {/* Quick Theme Switcher */}
                    <ThemeToggleButton className="header-action-btn" size={16} />

                    {/* Notification Bell */}
                    <button
                        onClick={async () => {
                            await markAllNotificationsRead();
                            navigate('/notifications');
                        }}
                        className="header-action-btn"
                        title="Notifications"
                        style={{ position: 'relative' }}
                    >
                        <Bell size={17} />
                        {unreadCount > 0 && <span className="mobile-badge-counter"></span>}
                    </button>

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
            <div className={`layout-container flex flex-col overflow-hidden relative full-width-mode ${hideBottomNav ? 'hide-bottom-nav' : ''}`} style={{ height: '100dvh' }}>
                <NotificationBanner />
                <div className="layout-ambient-glow absolute top-[10%] left-[20%] w-[350px] h-[350px] rounded-full bg-yellow-400 opacity-15 blur-[120px] pointer-events-none animate-pulse-slow z-0"></div>
                <div className="layout-ambient-glow absolute bottom-[20%] right-[15%] w-[450px] h-[450px] rounded-full bg-amber-300 opacity-20 blur-[150px] pointer-events-none animate-pulse-slow z-0"></div>

                {showHelpModal && renderHelpModal()}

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
                            <button onClick={verifySession} className="btn-verify">
                                I am still working
                            </button>
                        </div>
                    </div>
                )}

                {renderTopbar()}

                <div className="flex flex-1 min-h-0 overflow-hidden relative">
                    <aside className={`sidebar-container ${sidebarCollapsed ? 'collapsed' : ''}`}>
                        {renderSidebarContent()}
                    </aside>

                    <div className="flex-1 flex flex-col min-h-0 w-full min-w-0 relative">
                        <header className="mobile-header md:hidden">
                            <button onClick={() => setSidebarOpen(true)} className="mobile-hamburger">
                                <Menu className="h-5 w-5" />
                            </button>
                            <div className="mobile-brand-box">
                                <div className="mobile-brand-row">
                                    <span className="mobile-brand-name">Xpool</span>
                                    <span className="mobile-brand-pill">OFFICE</span>
                                </div>
                                <span className="mobile-brand-sub">{currentPageTitle}</span>
                            </div>
                            <div className="mobile-header-right">
                                <ThemeToggleButton className="mobile-refresh-btn" size={14} />
                                <button
                                    onClick={async () => {
                                        await markAllNotificationsRead();
                                        navigate('/notifications');
                                    }}
                                    className="mobile-refresh-btn"
                                    title="Notifications"
                                    style={{ position: 'relative' }}
                                >
                                    <Bell size={15} />
                                    {unreadCount > 0 && <span className="mobile-badge-counter"></span>}
                                </button>
                                <button 
                                    onClick={handleRefresh} 
                                    className={`mobile-refresh-btn ${isRefreshing ? 'spinning' : ''}`}
                                    title="Refresh"
                                >
                                    <RotateCw size={15} />
                                </button>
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
                                            const active = isItemActive(item.path);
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
                                        <div className="sidebar-divider" />
                                        <div style={{ padding: '0.25rem 0 0.75rem' }}>
                                            <ThemeModeSegmented compact />
                                        </div>
                                        <button
                                            onClick={() => {
                                                setSidebarOpen(false);
                                                handleLogoutClick();
                                            }}
                                            className="sidebar-item sidebar-item-logout"
                                            style={{ width: '100%', border: 'none', textAlign: 'left' }}
                                        >
                                            <LogOut className="sidebar-icon logout-icon-red" />
                                            <span className="font-semibold text-red-600">Sign Out</span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}

                        <main className={`flex-1 flex flex-col min-h-0 overflow-hidden ${hideBottomNav ? 'p-0' : 'p-0 md:px-6 md:pt-7 md:pb-6'} bg-background`}>
                            <div key={refreshKey} className="flex-1 flex flex-col min-h-0 overflow-hidden w-full max-w-[1600px] mx-auto h-full">
                                {children}
                            </div>
                        </main>

                        {!hideBottomNav && (
                            <nav className="bottom-nav-mobile">
                                {navItems.slice(0, 5).map((item) => {
                                    const Icon = item.icon;
                                    const active = isItemActive(item.path);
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
                        )}
                    </div>
                </div>

                <ConfirmModal
                    isOpen={showLogoutConfirm}
                    title="Confirm Sign Out"
                    message={isWorking 
                        ? "You are currently clocked in. Signing out will automatically end your work session and calculate your total working hours." 
                        : "Are you sure you want to sign out of your account?"}
                    confirmText="Confirm Sign Out"
                    cancelText="Back"
                    variant="danger"
                    onConfirm={confirmLogout}
                    onCancel={cancelLogout}
                />
            </div>
        );
    }

    // Default Mode (Dashboard, Admin, Profile, history, etc.)
    return (
        <div className={`layout-container flex flex-col overflow-hidden relative ${hideBottomNav ? 'hide-bottom-nav' : ''}`} style={{ height: '100dvh' }}>
            <NotificationBanner />
            <div className="layout-ambient-glow absolute top-[10%] left-[20%] w-[350px] h-[350px] rounded-full bg-yellow-400 opacity-15 blur-[120px] pointer-events-none animate-pulse-slow z-0"></div>
            <div className="layout-ambient-glow absolute bottom-[20%] right-[15%] w-[450px] h-[450px] rounded-full bg-amber-300 opacity-20 blur-[150px] pointer-events-none animate-pulse-slow z-0"></div>

            {showHelpModal && renderHelpModal()}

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

                        <button onClick={verifySession} className="btn-verify">
                            I am still working
                        </button>
                    </div>
                </div>
            )}

            {renderTopbar()}

            <div className="flex flex-1 min-h-0 overflow-hidden relative">
                <aside className={`sidebar-container ${sidebarCollapsed ? 'collapsed' : ''}`}>
                    {renderSidebarContent()}
                </aside>

                <div className="flex-1 flex flex-col min-h-0 w-full min-w-0 relative">
                    <header className="mobile-header md:hidden">
                        <button onClick={() => setSidebarOpen(true)} className="mobile-hamburger">
                            <Menu className="h-5 w-5" />
                        </button>
                        <div className="mobile-brand-box">
                            <div className="mobile-brand-row">
                                <span className="mobile-brand-name">Xpool</span>
                                <span className="mobile-brand-pill">OFFICE</span>
                            </div>
                            <span className="mobile-brand-sub">
                                {location.pathname === '/profile/skills'
                                    ? 'Manage Skills'
                                    : location.pathname === '/profile'
                                        ? (isAdmin ? 'Admin Profile' : 'Staff Profile')
                                        : currentPageTitle}
                            </span>
                        </div>
                        <div className="mobile-header-right">
                            <ThemeToggleButton className="mobile-refresh-btn" size={14} />
                            <button
                                onClick={async () => {
                                    await markAllNotificationsRead();
                                    navigate('/notifications');
                                }}
                                className="mobile-refresh-btn"
                                title="Notifications"
                                style={{ position: 'relative' }}
                            >
                                <Bell size={15} />
                                {unreadCount > 0 && <span className="mobile-badge-counter"></span>}
                            </button>
                            <button 
                                onClick={handleRefresh} 
                                className={`mobile-refresh-btn ${isRefreshing ? 'spinning' : ''}`}
                                title="Refresh"
                            >
                                <RotateCw size={15} />
                            </button>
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
                                            className={`sidebar-item ${isItemActive(item.path) ? 'active' : ''}`}
                                            style={{ marginBottom: '0.25rem' }}
                                        >
                                            <item.icon className="sidebar-icon" />
                                            <span>{item.label}</span>
                                        </Link>
                                    ))}
                                </div>
                                <div className="pt-3 border-t border-border mt-auto">
                                    <div style={{ marginBottom: '0.75rem' }}>
                                        <ThemeModeSegmented compact />
                                    </div>
                                    <div className="user-badge">
                                        <div className="user-badge-left">
                                            <div className={`user-avatar ${user?.avatar_url ? 'has-avatar' : ''}`}>
                                                {user?.avatar_url ? (
                                                    <img src={user.avatar_url} alt="Profile" className="user-avatar-img" />
                                                ) : (
                                                    user?.name?.charAt(0) || 'S'
                                                )}
                                            </div>
                                            <div className="user-info">
                                                <span className="user-name truncate">{user?.name}</span>
                                                <span className="user-role-badge">
                                                    {isAdmin ? 'ADMINISTRATOR' : 'STAFF'}
                                                </span>
                                            </div>
                                        </div>
                                        <button
                                            onClick={() => {
                                                setSidebarOpen(false);
                                                handleLogoutClick();
                                            }}
                                            className="btn-sidebar-user-logout"
                                            title="Sign Out"
                                        >
                                            <LogOut size={16} />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Main Content Area */}
                    <main className="flex-1 overflow-y-auto p-3 sm:p-4 md:p-6 lg:p-8 bg-background">
                        <div key={refreshKey} className="animate-slide-up w-full" style={{ maxWidth: '1400px', margin: '0 auto', paddingBottom: '7rem' }}>
                            {children}
                        </div>
                    </main>

                    {/* Mobile Bottom Navigation */}
                    {!hideBottomNav && (
                        <nav className="bottom-nav-mobile">
                            {navItems.slice(0, 5).map((item) => {
                                const Icon = item.icon;
                                const active = isItemActive(item.path);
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
                    )}
                </div>
            </div>

            <ConfirmModal
                isOpen={showLogoutConfirm}
                title="Confirm Sign Out"
                message={isWorking 
                    ? "You are currently clocked in. Signing out will automatically end your work session and calculate your total working hours." 
                    : "Are you sure you want to sign out of your account?"}
                confirmText="Confirm Sign Out"
                cancelText="Back"
                variant="danger"
                onConfirm={confirmLogout}
                onCancel={cancelLogout}
            />
        </div>
    );
}
