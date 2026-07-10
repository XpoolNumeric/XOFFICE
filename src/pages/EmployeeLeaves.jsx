import { useEffect, useState } from 'react';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { Calendar, PlusCircle, History, Trash2 } from 'lucide-react';
import './EmployeeLeaves.css';

import { pageInfo } from '../utils/pageInfo';

export default function EmployeeLeaves() {
    const { user } = useAuth();
    const [leaves, setLeaves] = useState([]);
    const [activeTab, setActiveTab] = useState('request');
    const [loading, setLoading] = useState(false);
    const [formData, setFormData] = useState({
        start_date: '',
        end_date: '',
        reason: ''
    });

    const [showSuccessModal, setShowSuccessModal] = useState(false);
    const [showDeleteModal, setShowDeleteModal] = useState(false);
    const [deleteTargetId, setDeleteTargetId] = useState(null);

    useEffect(() => {
        if (user) fetchMyLeaves();
    }, [user]);

    const fetchMyLeaves = async () => {
        try {
            const { data, error } = await supabase
                .from('leaves')
                .select('*')
                .eq('employee_id', user.id)
                .order('created_at', { ascending: false });

            if (error) throw error;
            setLeaves(data || []);
        } catch (error) {
            console.error('Error fetching leaves:', error);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setLoading(true);
        try {
            if (new Date(formData.end_date) < new Date(formData.start_date)) {
                throw new Error('End date cannot be before start date');
            }

            const { error } = await supabase
                .from('leaves')
                .insert([{
                    employee_id: user.id,
                    ...formData
                }]);

            if (error) throw error;

            setShowSuccessModal(true);
            setFormData({ start_date: '', end_date: '', reason: '' });
            fetchMyLeaves();
        } catch (error) {
            alert('Error submitting request: ' + error.message);
        } finally {
            setLoading(false);
        }
    };

    const closeSuccessModal = () => {
        setShowSuccessModal(false);
        setActiveTab('history');
    };

    const handleDelete = (id) => {
        setDeleteTargetId(id);
        setShowDeleteModal(true);
    };

    const confirmDelete = async () => {
        if (!deleteTargetId) return;

        try {
            const { error } = await supabase
                .from('leaves')
                .delete()
                .eq('id', deleteTargetId);

            if (error) throw error;

            fetchMyLeaves();
            setShowDeleteModal(false);
            setDeleteTargetId(null);
        } catch (error) {
            alert('Error deleting request: ' + error.message);
        }
    };

    const getStatusClass = (status) => {
        switch (status) {
            case 'approved': return 'approved';
            case 'rejected': return 'rejected';
            default: return 'pending';
        }
    };

    return (
        <Layout>
            {showSuccessModal && (
                <div className="modal-overlay">
                    <div className="modal-content">
                        <div className="modal-icon-wrapper success">
                            <img src="/LOGOOFFICE.png" alt="Company Logo" className="modal-logo" />
                        </div>

                        <h2 className="modal-title">Request Sent!</h2>
                        <p className="modal-message">Your leave request has been submitted successfully for approval.</p>

                        <button
                            onClick={closeSuccessModal}
                            className="modal-btn primary"
                        >
                            Return to Leaves
                        </button>
                    </div>
                </div>
            )}

            {showDeleteModal && (
                <div className="modal-overlay">
                    <div className="modal-content">
                        <div className="modal-icon-wrapper danger">
                            <img src="/LOGOOFFICE.png" alt="Company Logo" className="modal-logo" />
                        </div>

                        <h2 className="modal-title">Delete Request?</h2>
                        <p className="modal-message">Are you sure you want to delete this leave request? This action cannot be undone.</p>

                        <div className="modal-actions">
                            <button
                                onClick={() => setShowDeleteModal(false)}
                                className="modal-btn cancel"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={confirmDelete}
                                className="modal-btn danger"
                            >
                                Yes, Delete
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <div className="leaves-container">
                <div className="leaves-header">
                    <h1 className="page-title">
                        <Calendar className="header-icon" />
                        My Leaves
                    </h1>

                </div>

                <div className="tabs-container">
                    <button
                        onClick={() => setActiveTab('request')}
                        className={`tab-btn ${activeTab === 'request' ? 'active' : 'inactive'}`}
                    >
                        <PlusCircle className="h-4 w-4" />
                        New Request
                    </button>
                    <button
                        onClick={() => setActiveTab('history')}
                        className={`tab-btn ${activeTab === 'history' ? 'active' : 'inactive'}`}
                    >
                        <History className="h-4 w-4" />
                        History
                    </button>
                </div>

                {activeTab === 'request' ? (
                    <div className="form-card glass-card">
                        <form onSubmit={handleSubmit} className="leave-form">
                            <div className="form-row">
                                <div className="form-group">
                                    <label className="form-label">Start Date</label>
                                    <input
                                        type="date"
                                        required
                                        className="form-input"
                                        value={formData.start_date}
                                        onChange={e => setFormData({ ...formData, start_date: e.target.value })}
                                    />
                                </div>
                                <div className="form-group">
                                    <label className="form-label">End Date</label>
                                    <input
                                        type="date"
                                        required
                                        className="form-input"
                                        value={formData.end_date}
                                        onChange={e => setFormData({ ...formData, end_date: e.target.value })}
                                    />
                                </div>
                            </div>

                            <div className="form-group">
                                <label className="form-label">Reason</label>
                                <textarea
                                    required
                                    rows="3"
                                    className="form-textarea"
                                    value={formData.reason}
                                    onChange={e => setFormData({ ...formData, reason: e.target.value })}
                                    placeholder="Brief reason for leave..."
                                ></textarea>
                            </div>

                            <button
                                type="submit"
                                disabled={loading}
                                className="submit-btn"
                            >
                                {loading ? 'Submitting...' : 'Submit Request'}
                            </button>
                        </form>
                    </div>
                ) : (
                    <div className="history-card glass-card">
                        <div className="table-responsive">
                            <table className="history-table">
                                <thead>
                                    <tr>
                                        <th className="table-header">Period</th>
                                        <th className="table-header">Reason</th>
                                        <th className="table-header">Status</th>
                                        <th className="table-header">Applied On</th>
                                        <th className="table-header text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {leaves.length === 0 ? (
                                        <tr><td colSpan="5" className="empty-cell">No leave history found.</td></tr>
                                    ) : (
                                        leaves.map((leave) => (
                                            <tr key={leave.id}>
                                                <td className="table-cell date-cell">
                                                    {new Date(leave.start_date).toLocaleDateString()} - <br />
                                                    {new Date(leave.end_date).toLocaleDateString()}
                                                </td>
                                                <td className="table-cell reason-cell">{leave.reason}</td>
                                                <td className="table-cell">
                                                    <span className={`status-badge ${getStatusClass(leave.status)}`}>
                                                        {leave.status}
                                                    </span>
                                                </td>
                                                <td className="table-cell applied-on">
                                                    {new Date(leave.created_at).toLocaleDateString()}
                                                </td>
                                                <td className="table-cell text-right">
                                                    {leave.status === 'pending' && (
                                                        <button
                                                            onClick={() => handleDelete(leave.id)}
                                                            className="delete-btn"
                                                            title="Delete Request"
                                                        >
                                                            <Trash2 className="h-4 w-4" />
                                                        </button>
                                                    )}
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
            </div>
        </Layout>
    );
}
