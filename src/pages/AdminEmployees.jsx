import { useEffect, useState } from 'react';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { Users, UserPlus, Trash2, TrendingUp, Pencil } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import './AdminEmployees.css';

import { pageInfo } from '../utils/pageInfo';

export default function AdminEmployees() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [employees, setEmployees] = useState([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        if (user && user.role !== 'admin') {
            navigate('/');
        } else {
            fetchEmployees();
        }
    }, [user, navigate]);

    const fetchEmployees = async () => {
        try {
            const { data, error } = await supabase
                .from('employees')
                .select('*')
                .order('created_at', { ascending: false });

            if (error) throw error;
            setEmployees(data || []);
        } catch (error) {
            console.error('Error fetching employees:', error);
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async (id) => {
        if (!id) {
            alert("Error: Invalid Employee ID");
            return;
        }
        if (!window.confirm('Are you sure you want to delete this employee?')) return;
        try {
            const { error } = await supabase
                .from('employees')
                .delete()
                .eq('id', id);

            if (error) throw error;
            setEmployees(employees.filter(emp => emp.id !== id));
            // alert('Employee deleted successfully'); // Optional success message
        } catch (error) {
            console.error("Delete Error:", error);
            alert('Error deleting employee: ' + (error.message || JSON.stringify(error)));
        }
    };

    if (!user || user.role !== 'admin') return null;

    return (
        <Layout>
            <div className="admin-employees-container">
                <div className="admin-employees-header">
                    <div className="flex items-center gap-2">
                        <h1 className="page-title">
                            <Users className="title-icon" />
                            Employee Management
                        </h1>

                    </div>
                    <button
                        onClick={() => navigate('/admin/add-employee')}
                        className="add-employee-btn"
                    >
                        <UserPlus className="h-4 w-4" />
                        Add New Employee
                    </button>
                </div>

                {/* Desktop Table View */}
                <div className="desktop-table-card glass-card">
                    <div className="table-responsive">
                        <table className="employees-table">
                            <thead>
                                <tr>
                                    <th className="table-header-cell">Name</th>
                                    <th className="table-header-cell">Employee ID</th>
                                    <th className="table-header-cell">Job Role</th>
                                    <th className="table-header-cell">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr><td colSpan="4" className="loading-cell">Loading...</td></tr>
                                ) : employees.length === 0 ? (
                                    <tr><td colSpan="4" className="empty-cell">No employees found.</td></tr>
                                ) : (
                                    employees.map((emp) => (
                                        <tr key={emp.id}>
                                            <td className="table-cell employee-name">{emp.name}</td>
                                            <td className="table-cell">
                                                <span className="employee-id-badge">{emp.employee_id}</span>
                                            </td>
                                            <td className="table-cell job-role">{emp.job_role}</td>
                                            <td className="table-cell actions-cell">
                                                <button
                                                    onClick={() => navigate(`/admin/result/${emp.id}`)}
                                                    className="action-btn view"
                                                    title="View Stats"
                                                >
                                                    <TrendingUp className="h-4 w-4" />
                                                </button>
                                                <button
                                                    onClick={() => navigate(`/admin/edit-employee/${emp.id}`)}
                                                    className="action-btn edit"
                                                    title="Edit Employee"
                                                >
                                                    <Pencil className="h-4 w-4" />
                                                </button>
                                                <button
                                                    onClick={() => handleDelete(emp.id)}
                                                    className="action-btn delete"
                                                    title="Delete Employee"
                                                >
                                                    <Trash2 className="h-4 w-4" />
                                                </button>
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
                    ) : employees.length === 0 ? (
                        <div className="empty-cell">No employees found.</div>
                    ) : (
                        employees.map((emp) => (
                            <div key={emp.id} className="mobile-card glass-card">
                                <div className="mobile-card-header">
                                    <div>
                                        <h3 className="mobile-employee-name">{emp.name}</h3>
                                        <span className="mobile-id-badge">
                                            {emp.employee_id}
                                        </span>
                                    </div>
                                    <div className="mobile-actions">
                                        <button
                                            onClick={() => navigate(`/admin/result/${emp.id}`)}
                                            className="mobile-action-btn view"
                                            title="View Stats"
                                        >
                                            <TrendingUp className="h-4 w-4" />
                                        </button>
                                        <button
                                            onClick={() => navigate(`/admin/edit-employee/${emp.id}`)}
                                            className="mobile-action-btn edit"
                                            title="Edit Employee"
                                        >
                                            <Pencil className="h-4 w-4" />
                                        </button>
                                        <button
                                            onClick={() => handleDelete(emp.id)}
                                            className="mobile-action-btn delete"
                                            title="Delete Employee"
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </button>
                                    </div>
                                </div>
                                <div className="mobile-card-footer">
                                    <span>Role:</span>
                                    <span className="role-value">{emp.job_role}</span>
                                </div>
                            </div>
                        ))
                    )}
                </div>
            </div>
        </Layout>
    );
}
