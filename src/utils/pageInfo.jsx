// Page information content for both admin and employee roles

export const pageInfo = {
    // Shared / Common Pages
    dashboard: {
        admin: {
            title: "Admin Dashboard",
            content: (
                <div className="space-y-4">
                    <div className="bg-yellow-50 border-l-4 border-yellow-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-yellow-900 mb-2">👋 Welcome, Admin!</h3>
                        <p className="text-gray-700">
                            The dashboard gives you a quick overview of company activity.
                        </p>
                    </div>
                    <div className="space-y-3">
                        <h3 className="font-bold text-gray-900 text-lg">💡 Quick Tips</h3>
                        <ul className="list-disc list-inside space-y-1 text-sm text-gray-700">
                            <li>Use the sidebar to navigate between reports, employee management, and leave requests.</li>
                            <li>Check the All Reports page for detailed daily attendance logs.</li>
                            <li>Monitor leave requests regularly to ensure smooth operations.</li>
                        </ul>
                    </div>
                </div>
            )
        },
        employee: {
            title: "My Dashboard",
            content: (
                <div className="space-y-4">
                    <div className="bg-yellow-50 border-l-4 border-yellow-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-yellow-900 mb-2">🚀 Getting Started</h3>
                        <p className="text-gray-700">
                            Track your work hours and verify your presence through this dashboard.
                        </p>
                    </div>
                    <div className="space-y-3">
                        <h3 className="font-bold text-gray-900 text-lg">✨ Features</h3>
                        <div className="bg-blue-50 p-3 rounded-lg">
                            <h4 className="font-semibold text-blue-900 mb-1">⏱️ Session Control</h4>
                            <p className="text-sm text-gray-700">Click the Play button to Check In and the Stop button to Check Out.</p>
                        </div>
                        <div className="bg-green-50 p-3 rounded-lg">
                            <h4 className="font-semibold text-green-900 mb-1">🛡️ Verification</h4>
                            <p className="text-sm text-gray-700">Every 30 minutes, a modal will appear. Simply click "I am still working" to continue your session.</p>
                        </div>
                    </div>
                    <div className="bg-red-50 border border-red-100 p-4 rounded-lg text-sm">
                        <strong>⚠️ Notice:</strong> If you miss the verification countdown (5 mins), you will be automatically checked out to ensure accurate hour tracking.
                    </div>
                </div>
            )
        }
    },

    // Employee Pages
    employeeLeaves: {
        admin: {
            title: "Leave Management",
            content: (
                <div className="space-y-4">
                    <div className="bg-blue-50 border-l-4 border-blue-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-blue-900 mb-2">📋 Overview</h3>
                        <p className="text-gray-700">
                            Manage and review all employee leave requests.
                        </p>
                    </div>

                    <div className="space-y-3">
                        <h3 className="font-bold text-gray-900 text-lg">✨ Actions</h3>
                        <div className="bg-green-50 p-3 rounded-lg">
                            <h4 className="font-semibold text-green-900 mb-1">✅ Approve</h4>
                            <p className="text-sm text-gray-700">Approve pending requests after verifying team availability.</p>
                        </div>
                        <div className="bg-red-50 p-3 rounded-lg">
                            <h4 className="font-semibold text-red-900 mb-1">❌ Reject</h4>
                            <p className="text-sm text-gray-700">Decline requests with clear communication to the employee.</p>
                        </div>
                    </div>
                </div>
            )
        },
        employee: {
            title: "Leave Requests",
            content: (
                <div className="space-y-4">
                    <div className="bg-purple-50 border-l-4 border-purple-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-purple-900 mb-2">📋 Overview</h3>
                        <p className="text-gray-700">
                            Apply for leaves and track their approval status.
                        </p>
                    </div>
                    <div className="space-y-3">
                        <h3 className="font-bold text-gray-900 text-lg">✨ How it works</h3>
                        <ul className="list-decimal list-inside space-y-2 text-sm text-gray-700">
                            <li>Submit a new request with dates and reason.</li>
                            <li>Wait for admin to review (Pending status).</li>
                            <li>Check history to see if it's Approved or Rejected.</li>
                            <li>You can only delete "Pending" requests.</li>
                        </ul>
                    </div>
                </div>
            )
        }
    },

    history: {
        admin: null,
        employee: {
            title: "Attendance History",
            content: (
                <div className="space-y-4">
                    <div className="bg-yellow-50 border-l-4 border-yellow-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-yellow-900 mb-2">📊 Analytics</h3>
                        <p className="text-gray-700">
                            Detailed breakdown of your attendance and work patterns.
                        </p>
                    </div>
                    <div className="bg-indigo-50 p-4 rounded-lg">
                        <h4 className="font-bold text-indigo-900 mb-2">📈 Chart Legend</h4>
                        <div className="flex items-center gap-4 text-xs">
                            <div className="flex items-center gap-1.5">
                                <div className="h-3 w-3 bg-green-500 rounded"></div>
                                <span>Full Day (8+ hrs)</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                                <div className="h-3 w-3 bg-yellow-500 rounded"></div>
                                <span>Partial Day</span>
                            </div>
                        </div>
                    </div>
                </div>
            )
        }
    },

    chat: {
        admin: {
            title: "Admin Communications",
            content: (
                <div className="space-y-4">
                    <div className="bg-blue-50 border-l-4 border-blue-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-blue-900 mb-2">💬 Secure Chat</h3>
                        <p className="text-gray-700">
                            Collaborate with the admin team and broadcast to the whole office.
                        </p>
                    </div>
                    <div className="space-y-3">
                        <div className="p-3 bg-blue-50 rounded-lg">
                            <h4 className="font-semibold text-blue-900">🌐 Common Room</h4>
                            <p className="text-xs">Broadcast announcements to all employees.</p>
                        </div>
                        <div className="p-3 bg-red-50 rounded-lg">
                            <h4 className="font-semibold text-red-900">🛡️ Admin Room</h4>
                            <p className="text-xs">Private discussion area for founders and HR.</p>
                        </div>
                    </div>
                </div>
            )
        },
        employee: {
            title: "Office Chat",
            content: (
                <div className="space-y-4">
                    <div className="bg-purple-50 border-l-4 border-purple-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-purple-900 mb-2">💬 Stay Connected</h3>
                        <p className="text-gray-700">
                            Talk to everyone or just your specific team.
                        </p>
                    </div>
                    <div className="space-y-3">
                        <div className="p-3 bg-blue-50 rounded-lg">
                            <h4 className="font-semibold text-blue-900">🌐 Common Room</h4>
                            <p className="text-xs">General office discussions.</p>
                        </div>
                        <div className="p-3 bg-purple-50 rounded-lg">
                            <h4 className="font-semibold text-purple-900">👥 Team Room</h4>
                            <p className="text-xs">Private channel for your specific job role team.</p>
                        </div>
                    </div>
                </div>
            )
        }
    },

    // Admin-only pages
    adminReports: {
        admin: {
            title: "Organization Reports",
            content: (
                <div className="space-y-4">
                    <div className="bg-indigo-50 border-l-4 border-indigo-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-indigo-900 mb-2">📋 Daily Overview</h3>
                        <p className="text-gray-700">
                            Monitor real-time attendance across the whole company.
                        </p>
                    </div>
                    <div className="bg-yellow-50 p-4 rounded-lg text-sm text-gray-700">
                        <ul className="list-disc list-inside space-y-1">
                            <li>Filter records by date to see past logs.</li>
                            <li>See total hours and check-in/out times for everyone.</li>
                            <li>Status: "Working" means the employee is currently active.</li>
                        </ul>
                    </div>
                </div>
            )
        },
        employee: null
    },

    adminEmployees: {
        admin: {
            title: "Team Directory",
            content: (
                <div className="space-y-4">
                    <div className="bg-indigo-50 border-l-4 border-indigo-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-indigo-900 mb-2">👥 Manage Staff</h3>
                        <p className="text-gray-700">
                            Add, edit, or remove employees and view their performance stats.
                        </p>
                    </div>
                </div>
            )
        },
        employee: null
    },

    adminEmployeeStats: {
        admin: {
            title: "Performance Analytics",
            content: (
                <div className="space-y-4">
                    <div className="bg-blue-50 border-l-4 border-blue-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-blue-900 mb-2">📈 Individual Metrics</h3>
                        <p className="text-gray-700">
                            Analyze attendance patterns and total work hours for specific employees.
                        </p>
                    </div>
                </div>
            )
        },
        employee: null
    },

    adminExport: {
        admin: {
            title: "Data Export",
            content: (
                <div className="space-y-4">
                    <div className="bg-green-50 border-l-4 border-green-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-green-900 mb-2">📥 Excel Reports</h3>
                        <p className="text-gray-700">
                            Download attendance data for payroll or external processing.
                        </p>
                    </div>
                    <div className="p-3 bg-gray-50 border rounded-lg text-xs space-y-1">
                        <p><strong>Daily:</strong> Exactly the selected day.</p>
                        <p><strong>Weekly:</strong> 7 days ending on selected day.</p>
                        <p><strong>Monthly:</strong> 30 days ending on selected day.</p>
                    </div>
                </div>
            )
        },
        employee: null
    },

    adminScanner: {
        admin: {
            title: "Attendance Scanner Console",
            content: (
                <div className="space-y-4">
                    <div className="bg-yellow-50 border-l-4 border-yellow-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-yellow-900 mb-2">📷 QR & Barcode Attendance</h3>
                        <p className="text-gray-700">
                            Scan employee barcode credentials to record check-in/out logs automatically.
                        </p>
                    </div>
                    <div className="space-y-2 text-sm text-gray-700">
                        <p><strong>Checking In:</strong> The first scan of the day registers the arrival time and sets status to Present.</p>
                        <p><strong>Checking Out:</strong> The second scan registers the departure, calculating working hours, overtime, and break times.</p>
                        <p><strong>Scanner Focus:</strong> The scan input is locked to auto-focus, permitting rapid scans without mouse clicks.</p>
                    </div>
                </div>
            )
        },
        employee: null
    },

    profile: {
        admin: {
            title: "Admin Profile",
            content: (
                <div className="space-y-4">
                    <div className="bg-yellow-50 border-l-4 border-yellow-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-yellow-900 mb-2">👤 Admin Profile</h3>
                        <p className="text-gray-700">
                            Manage your administrative account settings, credentials, and profile image.
                        </p>
                    </div>
                </div>
            )
        },
        employee: {
            title: "My Profile",
            content: (
                <div className="space-y-4">
                    <div className="bg-yellow-50 border-l-4 border-yellow-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-yellow-900 mb-2">👤 Personal Profile</h3>
                        <p className="text-gray-700">
                            View and edit your personal information, contact details, and upload your profile picture.
                        </p>
                    </div>
                </div>
            )
        }
    }
};
