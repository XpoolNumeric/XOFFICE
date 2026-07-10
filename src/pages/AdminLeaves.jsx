import { useEffect, useState } from 'react';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { Calendar, CheckCircle, XCircle, Clock } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import './AdminLeaves.css';

import { pageInfo } from '../utils/pageInfo';

export default function AdminLeaves() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [leaves, setLeaves] = useState([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        if (user && user.role !== 'admin') {
            navigate('/');
        } else {
            fetchLeaves();
        }
    }, [user, navigate]);

    const fetchLeaves = async () => {
        try {
            const { data, error } = await supabase
                .from('leaves')
                .select(`
                    *,
                    employees ( name, employee_id )
                `)
                .order('created_at', { ascending: false });

            if (error) throw error;
            setLeaves(data || []);
        } catch (error) {
            console.error('Error fetching leaves:', error);
        } finally {
            setLoading(false);
        }
    };

    const handleStatusUpdate = async (id, status) => {
        try {
            const { error } = await supabase
                .from('leaves')
                .update({ status })
                .eq('id', id);

            if (error) throw error;

            // Update local state
            setLeaves(leaves.map(leave =>
                leave.id === id ? { ...leave, status } : leave
            ));
        } catch (error) {
            alert('Error updating leave status: ' + error.message);
        }
    };

    const getStatusClass = (status) => {
        switch (status) {
            case 'approved': return 'approved';
            case 'rejected': return 'rejected';
            default: return 'pending';
        }
    };

    if (!user || user.role !== 'admin') return null;

    return (
        <Layout>
            <div className="admin-leaves-container">
                <div className="leaves-header">
                    <h1 className="page-title">
                        <Calendar className="header-icon" />
                        Leave Management
                    </h1>

                </div>

                {/* Desktop Table View */}
                <div className="desktop-table-card glass-card">
                    <div className="table-responsive">
                        <table className="leaves-table">
                            <thead>
                                <tr>
                                    <th className="table-header-cell">Employee</th>
                                    <th className="table-header-cell">Period</th>
                                    <th className="table-header-cell">Reason</th>
                                    <th className="table-header-cell">Status</th>
                                    <th className="table-header-cell">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr><td colSpan="5" className="loading-cell">Loading...</td></tr>
                                ) : leaves.length === 0 ? (
                                    <tr><td colSpan="5" className="empty-cell">No leave requests found.</td></tr>
                                ) : (
                                    leaves.map((leave) => (
                                        <tr key={leave.id}>
                                            <td className="table-cell">
                                                <div className="employee-name">{leave.employees?.name}</div>
                                                <div className="employee-id">{leave.employees?.employee_id}</div>
                                            </td>
                                            <td className="table-cell date-text">
                                                {new Date(leave.start_date).toLocaleDateString()} - {new Date(leave.end_date).toLocaleDateString()}
                                            </td>
                                            <td className="table-cell reason-text">{leave.reason}</td>
                                            <td className="table-cell">
                                                <span className={`status-badge ${getStatusClass(leave.status)}`}>
                                                    {leave.status === 'approved' && <CheckCircle className="status-icon" />}
                                                    {leave.status === 'rejected' && <XCircle className="status-icon" />}
                                                    {leave.status === 'pending' && <Clock className="status-icon" />}
                                                    <span className="capitalize">{leave.status}</span>
                                                </span>
                                            </td>
                                            <td className="table-cell">
                                                {leave.status === 'pending' && (
                                                    <div className="action-buttons">
                                                        <button
                                                            onClick={() => handleStatusUpdate(leave.id, 'approved')}
                                                            className="action-btn approve"
                                                        >
                                                            Approve
                                                        </button>
                                                        <button
                                                            onClick={() => handleStatusUpdate(leave.id, 'rejected')}
                                                            className="action-btn reject"
                                                        >
                                                            Reject
                                                        </button>
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* Mobile Card View */}
                <div className="mobile-grid">
                    {loading ? (
                        <div className="loading-cell">Loading...</div>
                    ) : leaves.length === 0 ? (
                        <div className="empty-cell">No leave requests found.</div>
                    ) : (
                        leaves.map((leave) => (
                            <div key={leave.id} className="mobile-card glass-card">
                                <div className="mobile-card-header">
                                    <div>
                                        <h3 className="mobile-employee-name">{leave.employees?.name}</h3>
                                        <span className="mobile-id">{leave.employees?.employee_id}</span>
                                    </div>
                                    <span className={`status-badge ${getStatusClass(leave.status)}`}>
                                        {leave.status === 'approved' && <CheckCircle className="status-icon" />}
                                        {leave.status === 'rejected' && <XCircle className="status-icon" />}
                                        {leave.status === 'pending' && <Clock className="status-icon" />}
                                        <span className="capitalize">{leave.status}</span>
                                    </span>
                                </div>

                                <div className="mobile-details">
                                    <div className="detail-row">
                                        <span className="detail-label">Date:</span>
                                        <span className="detail-value">
                                            {new Date(leave.start_date).toLocaleDateString()} - {new Date(leave.end_date).toLocaleDateString()}
                                        </span>
                                    </div>
                                    <div className="detail-row spaced">
                                        <span className="detail-label shrink-0">Reason:</span>
                                        <span className="detail-value truncate">{leave.reason}</span>
                                    </div>
                                </div>

                                {leave.status === 'pending' && (
                                    <div className="mobile-actions">
                                        <button
                                            onClick={() => handleStatusUpdate(leave.id, 'approved')}
                                            className="mobile-action-btn approve"
                                        >
                                            Approve
                                        </button>
                                        <button
                                            onClick={() => handleStatusUpdate(leave.id, 'rejected')}
                                            className="mobile-action-btn reject"
                                        >
                                            Reject
                                        </button>
                                    </div>
                                )}
                            </div>
                        ))
                    )}
                </div>
            </div>
        </Layout>
    );
}
