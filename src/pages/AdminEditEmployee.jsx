import { useState, useEffect } from 'react';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { invalidateEmployeesDirectory } from '../services/employeeDirectoryService';
import { useAuth } from '../context/AuthContext';
import { UserCog, ArrowLeft, Save } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import './AdminAddEmployee.css'; // Reusing the same CSS

export default function AdminEditEmployee() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const { id } = useParams();
    const [loading, setLoading] = useState(false);
    const [fetching, setFetching] = useState(true);
    const [initialEmail, setInitialEmail] = useState('');
    const [formData, setFormData] = useState({
        name: '',
        employee_id: '',
        email: '',
        password: '',
        job_role: '',
        role: 'employee'
    });

    useEffect(() => {
        if (!user || user.role !== 'admin') {
            navigate('/');
            return;
        }
        fetchEmployee();
    }, [user, navigate, id]);

    const fetchEmployee = async () => {
        try {
            const { data, error } = await supabase
                .from('employees')
                .select('*')
                .eq('id', id)
                .single();

            if (error) throw error;

            invalidateEmployeesDirectory(id);
            if (data) {
                const normalizedEmail = data.email ? String(data.email).trim().toLowerCase() : '';
                setInitialEmail(normalizedEmail);
                setFormData({
                    name: data.name,
                    employee_id: data.employee_id,
                    email: normalizedEmail,
                    password: data.password || '', // Handle cases where password might not be returned or needed
                    job_role: data.job_role,
                    role: data.role || 'employee'
                });
            }
        } catch (error) {
            console.error('Error fetching employee:', error);
            alert('Error fetching employee details: ' + error.message);
            navigate('/admin/employees');
        } finally {
            setFetching(false);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setLoading(true);
        try {
            const normalizedNewEmail = formData.email ? formData.email.trim().toLowerCase() : '';
            const updatePayload = {
                name: formData.name,
                employee_id: formData.employee_id,
                email: normalizedNewEmail || null,
                password: formData.password,
                job_role: formData.job_role,
                role: formData.role
            };

            // Reset stale Google OAuth link when Admin changes or clears the employee's email
            if (normalizedNewEmail !== initialEmail) {
                updatePayload.google_auth_user_id = null;
                updatePayload.google_email = null;
            }

            // Update employee data
            const { error } = await supabase
                .from('employees')
                .update(updatePayload)
                .eq('id', id);

            if (error) throw error;

            invalidateEmployeesDirectory(id);

            alert('Employee updated successfully!');
            navigate('/admin/employees');
        } catch (error) {
            console.error('Error updating employee:', error);
            alert('Error updating employee: ' + error.message);
        } finally {
            setLoading(false);
        }
    };

    if (!user || user.role !== 'admin') return null;
    if (fetching) return <div className="flex h-screen items-center justify-center">Loading employee details...</div>;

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
                            <UserCog className="header-icon" />
                            Edit Employee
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
                            <label className="form-label">Authorized Google Email</label>
                            <input
                                type="email"
                                className="form-input"
                                value={formData.email}
                                onChange={e => setFormData({ ...formData, email: e.target.value })}
                                placeholder="e.g. employee@gmail.com (for Continue with Google)"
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
                                placeholder="Enter password to update"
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
                                {loading ? 'Updating...' : (
                                    <>
                                        <Save className="h-4 w-4" />
                                        Update Employee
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
