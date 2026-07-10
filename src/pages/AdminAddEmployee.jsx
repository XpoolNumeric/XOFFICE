import { useState } from 'react';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { UserPlus, ArrowLeft, Save } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import './AdminAddEmployee.css';

import { pageInfo } from '../utils/pageInfo';

export default function AdminAddEmployee() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [loading, setLoading] = useState(false);
    const [formData, setFormData] = useState({
        name: '',
        employee_id: '',
        password: '',
        job_role: '',
        role: 'employee'
    });

    const handleSubmit = async (e) => {
        e.preventDefault();
        setLoading(true);
        try {
            const { error } = await supabase
                .from('employees')
                .insert([formData]);

            if (error) throw error;

            alert('Employee added successfully!');
            navigate('/admin/employees');
        } catch (error) {
            console.error("Add Employee Error:", error);
            alert('Error adding employee: ' + (error.message || error.details || JSON.stringify(error)));
        } finally {
            setLoading(false);
        }
    };

    if (!user || user.role !== 'admin') return null;

    return (
        <Layout>
            <div className="add-employee-container">
                <div className="add-employee-header">
                    <div className="header-left">
                        <button
                            onClick={() => navigate('/admin/employees')}
                            className="back-button"
                        >
                            <ArrowLeft className="h-6 w-6" />
                        </button>
                        <h1 className="header-title">
                            <UserPlus className="header-icon" />
                            Add New Employee
                        </h1>
                    </div>

                </div>

                <div className="form-card glass-card">
                    <form onSubmit={handleSubmit} className="employee-form">
                        <div className="form-group">
                            <label className="form-label">Full Name</label>
                            <input
                                type="text"
                                required
                                className="form-input"
                                value={formData.name}
                                onChange={e => setFormData({ ...formData, name: e.target.value })}
                                placeholder="e.g. John Doe"
                            />
                        </div>

                        <div className="form-group">
                            <label className="form-label">Employee ID</label>
                            <input
                                type="text"
                                required
                                className="form-input"
                                value={formData.employee_id}
                                onChange={e => setFormData({ ...formData, employee_id: e.target.value })}
                                placeholder="e.g. EMP001"
                            />
                        </div>

                        <div className="form-group">
                            <label className="form-label">Job Role</label>
                            <input
                                type="text"
                                required
                                className="form-input"
                                value={formData.job_role}
                                onChange={e => setFormData({ ...formData, job_role: e.target.value })}
                                placeholder="e.g. Senior Developer"
                            />
                        </div>

                        <div className="form-group">
                            <label className="form-label">Password</label>
                            <input
                                type="text"
                                required
                                className="form-input"
                                value={formData.password}
                                onChange={e => setFormData({ ...formData, password: e.target.value })}
                                placeholder="Enter temporary password"
                            />
                        </div>

                        <div className="form-group">
                            <label className="form-label">Role Permission</label>
                            <select
                                className="form-select"
                                value={formData.role}
                                onChange={e => setFormData({ ...formData, role: e.target.value })}
                            >
                                <option value="employee">Employee</option>
                                <option value="admin">Admin</option>
                            </select>
                        </div>

                        <div className="form-actions">
                            <button
                                type="button"
                                onClick={() => navigate('/admin/employees')}
                                className="cancel-btn"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={loading}
                                className="submit-btn"
                            >
                                {loading ? 'Saving...' : (
                                    <>
                                        <Save className="h-4 w-4" />
                                        Save Employee
                                    </>
                                )}
                            </button>
                        </div>
                    </form>
                </div>
            </div>
        </Layout>
    );
}
