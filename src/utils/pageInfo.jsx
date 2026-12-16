// Page information content for both admin and employee roles

export const pageInfo = {
    // Shared / Common Pages
    tasks: {
        admin: {
            title: "Daily Task Scheduler",
            content: (
                <div className="space-y-4">
                    <div className="bg-yellow-50 border-l-4 border-yellow-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-yellow-900 mb-2">✉️ Task Dispatch Console</h3>
                        <p className="text-gray-700">
                            Schedule and dispatch daily directives to employees using an executive email format.
                        </p>
                    </div>
                    <div className="space-y-3">
                        <h3 className="font-bold text-gray-900 text-lg">💡 How to Schedule</h3>
                        <ul className="list-disc list-inside space-y-1 text-sm text-gray-700">
                            <li>Click "Schedule New Task" to open the Email Memo Composer.</li>
                            <li>Select the target employee, specify priority, due time, and briefing instructions.</li>
                            <li>Track live progress from Pending to In Progress to Completed.</li>
                        </ul>
                    </div>
                </div>
            )
        },
        employee: {
            title: "My Daily Tasks",
            content: (
                <div className="space-y-4">
                    <div className="bg-yellow-50 border-l-4 border-yellow-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-yellow-900 mb-2">📋 Daily Work Directives</h3>
                        <p className="text-gray-700">
                            View official directives dispatched by management, start tasks, and submit completion notes.
                        </p>
                    </div>
                    <div className="space-y-3">
                        <h3 className="font-bold text-gray-900 text-lg">✨ Workflow</h3>
                        <ul className="list-disc list-inside space-y-1 text-sm text-gray-700">
                            <li>Click on any task card to read the complete executive email memo.</li>
                            <li>Click "Start Task" to update your status to In Progress.</li>
                            <li>Upon finishing deliverables, click "Mark Completed" and attach completion remarks.</li>
                        </ul>
                    </div>
                </div>
            )
        },
    },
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
            title: "Attendance Scanner",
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
                        <p><strong>Checking Out:</strong> The second scan registers the departure (or auto check-out runs at 6:00 PM).</p>
                        <p><strong>Manual Attendance:</strong> Mark, verify, or audit daily employee attendance cleanly in one place.</p>
                    </div>
                </div>
            )
        },
        employee: {
            title: "Attendance",
            content: (
                <div className="space-y-4">
                    <div className="bg-yellow-50 border-l-4 border-yellow-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-yellow-900 mb-2">📷 Daily Attendance</h3>
                        <p className="text-gray-700">
                            Scan your ID barcode/QR, use GPS check-in, or mark your attendance below.
                        </p>
                    </div>
                    <div className="space-y-2 text-sm text-gray-700">
                        <p><strong>First Check-In:</strong> Logs your arrival time cleanly (one entry per calendar day).</p>
                        <p><strong>Auto Check-Out:</strong> Daytime shifts automatically close at 6:00 PM if not checked out earlier.</p>
                    </div>
                </div>
            )
        }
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
    },

    expenses: {
        admin: {
            title: "Reimbursement Review",
            content: (
                <div className="space-y-4">
                    <div className="bg-yellow-50 border-l-4 border-yellow-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-yellow-900 mb-2">💳 Staff Reimbursements</h3>
                        <p className="text-gray-700">
                            Verify staff out-of-pocket expenses, inspect attached receipts, approve valid requests, or settle disbursed payments.
                        </p>
                    </div>
                    <div className="space-y-2 text-sm text-gray-700">
                        <p><strong>Approve:</strong> Acknowledges the expense is valid under company policy.</p>
                        <p><strong>Settle:</strong> Confirms the amount has been reimbursed to the employee via bank or cash.</p>
                        <p><strong>Reject:</strong> Requires an explanatory reason so the employee knows why it was declined.</p>
                    </div>
                </div>
            )
        },
        employee: {
            title: "Expense Reimbursements",
            content: (
                <div className="space-y-4">
                    <div className="bg-yellow-50 border-l-4 border-yellow-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-yellow-900 mb-2">🧾 How to Claim Expenses</h3>
                        <p className="text-gray-700">
                            Claim back money spent from your pocket for official company business.
                        </p>
                    </div>
                    <div className="space-y-3 text-sm text-gray-700">
                        <div className="bg-blue-50 p-3 rounded-lg">
                            <h4 className="font-semibold text-blue-900 mb-1">📸 Attach Clear Bills</h4>
                            <p className="text-xs">Take a sharp photo of the food receipt, fuel bill, or ticket to expedite approval.</p>
                        </div>
                        <div className="bg-amber-50 p-3 rounded-lg">
                            <h4 className="font-semibold text-amber-900 mb-1">⏳ Status Workflow</h4>
                            <p className="text-xs">Pending (Under review) ➔ Approved ➔ Settled (Paid to your account).</p>
                        </div>
                        <div className="bg-purple-50 p-3 rounded-lg">
                            <h4 className="font-semibold text-purple-900 mb-1">✏️ Edit / Delete Policy</h4>
                            <p className="text-xs">You can edit or delete a claim only while it is in "Pending" status.</p>
                        </div>
                    </div>
                </div>
            )
        }
    },

    adminExpenses: {
        admin: {
            title: "Master Expense & Accounts Console",
            content: (
                <div className="space-y-4">
                    <div className="bg-indigo-50 border-l-4 border-indigo-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-indigo-900 mb-2">🏢 Master Expense Management</h3>
                        <p className="text-gray-700">
                            Complete financial control over staff reimbursements, direct company overheads, and audit reports.
                        </p>
                    </div>
                    <div className="space-y-2 text-sm text-gray-700">
                        <p><strong>Tab 1 (Approvals):</strong> Review staff claims, zoom into bill photos, approve or reject with reasons, and mark as settled.</p>
                        <p><strong>Tab 2 (Direct Expenses):</strong> Log company bills (Rent, EB, Wi-Fi, pantry supplies, vendor payouts).</p>
                        <p><strong>Tab 3 (Analytics):</strong> Interactive Recharts visual breakdown of monthly spending trends and category percentages.</p>
                        <p><strong>Tab 4 (Export):</strong> One-click download of Excel spreadsheets (.xlsx) or formatted PDF vouchers (.pdf).</p>
                    </div>
                </div>
            )
        },
        employee: null
    },
    adminBroadcast: {
        admin: {
            title: "Announcement Center",
            content: (
                <div className="space-y-4">
                    <div className="bg-amber-50 border-l-4 border-amber-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-amber-900 mb-2">📢 Announcement Center</h3>
                        <p className="text-gray-700">
                            Send instant company announcements and push alerts to all employees, specific teams (or separate messages per team), particular individuals, or admins.
                        </p>
                    </div>
                </div>
            )
        },
        employee: null
    },
    adminEmployeeProofs: {
        admin: {
            title: "Employees Proof",
            content: (
                <div className="space-y-4">
                    <div className="bg-amber-50 border-l-4 border-amber-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-amber-900 mb-2">🛡️ Employees Proof Vault</h3>
                        <p className="text-gray-700">
                            Browse all employee profiles, inspect their profile records, and upload, view, download, or delete verification documents.
                        </p>
                    </div>
                    <div className="space-y-2 text-sm text-gray-700">
                        <p><strong>Visit Any Profile:</strong> Click any employee card to view their full profile and proof documents.</p>
                        <p><strong>Upload & Manage:</strong> Both employees (own profile) and admins (any profile) can upload proofs, while only Admins can delete documents.</p>
                    </div>
                </div>
            )
        },
        employee: null
    },
    adminPoints: {
        admin: {
            title: "Discipline Points Manager",
            content: (
                <div className="space-y-4">
                    <div className="bg-amber-50 border-l-4 border-amber-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-amber-900 mb-2">🏆 Monthly 100-Point System</h3>
                        <p className="text-gray-700">
                            Every Employee and Admin resets to 100 discipline points each month. Deductions are applied manually per condition with instant alert notifications.
                        </p>
                    </div>
                    <div className="space-y-2 text-sm text-gray-700">
                        <p><strong>Authority Rules:</strong> Admins can manage Staff points; only the CEO can decrease or revert Administrator points.</p>
                        <p><strong>Deduction Rules:</strong> ID Card (-2), Lack of Everyday Work (-3), Uninformed Leave (-5), Extra Informed Leave beyond 2 free days/month (-1/day), Unobey Order (-1).</p>
                    </div>
                </div>
            )
        },
        employee: null
    },
    pointsHistory: {
        admin: {
            title: "Points History",
            content: (
                <div className="space-y-4">
                    <div className="bg-amber-50 border-l-4 border-amber-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-amber-900 mb-2">📜 Monthly Points History</h3>
                        <p className="text-gray-700">
                            Review monthly discipline score rule breakdowns and individual deduction entries by month.
                        </p>
                    </div>
                </div>
            )
        },
        employee: {
            title: "Points History",
            content: (
                <div className="space-y-4">
                    <div className="bg-amber-50 border-l-4 border-amber-500 p-4 rounded-r-lg">
                        <h3 className="font-bold text-amber-900 mb-2">📜 Monthly Points History</h3>
                        <p className="text-gray-700">
                            Review your monthly discipline score breakdown and deduction log across months.
                        </p>
                    </div>
                </div>
            )
        }
    }
};
