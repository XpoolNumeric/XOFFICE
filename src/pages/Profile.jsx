import { useState, useEffect } from 'react';
import Layout from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { User, Briefcase, Hash, Shield, Clock, Calendar, Award, Camera, Loader2 } from 'lucide-react';
import { formatDecimalHours } from '../utils/formatTime';
import './Profile.css';

export default function Profile() {
    const { user, updateUser } = useAuth();
    const [uploading, setUploading] = useState(false);

    const handleAvatarUpload = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const fileExt = file.name.split('.').pop();
        const allowedExtensions = ['jpg', 'jpeg', 'png', 'gif', 'webp'];
        if (!allowedExtensions.includes(fileExt.toLowerCase())) {
            alert('Please upload an image file (jpg, jpeg, png, gif, webp).');
            return;
        }

        try {
            setUploading(true);
            const filePath = `${user.id}/${Date.now()}.${fileExt}`;

            const { data: uploadData, error: uploadError } = await supabase.storage
                .from('avatars')
                .upload(filePath, file, {
                    cacheControl: '3600',
                    upsert: true
                });

            if (uploadError) throw uploadError;

            const { data: { publicUrl } } = supabase.storage
                .from('avatars')
                .getPublicUrl(filePath);

            const { error: updateError } = await supabase
                .from('employees')
                .update({ avatar_url: publicUrl })
                .eq('id', user.id);

            if (updateError) throw updateError;

            updateUser({ avatar_url: publicUrl });
        } catch (error) {
            console.error('Error uploading avatar:', error);
            alert('Failed to upload profile picture: ' + (error.message || JSON.stringify(error)));
        } finally {
            setUploading(false);
        }
    };
    const [stats, setStats] = useState({
        totalHours: 0,
        daysWorked: 0,
        avgHours: 0,
        performance: 'Good',
        performanceStatus: 'good',
        attendanceRate: 0,
        consistency: 'Good',
        consistencyStatus: 'good'
    });

    useEffect(() => {
        if (user) fetchStats();
    }, [user]);

    const fetchStats = async () => {
        try {
            const { data, error } = await supabase
                .from('attendance')
                .select('total_hours, date')
                .eq('employee_id', user.id);

            if (error) throw error;

            const totalHours = data.reduce((acc, curr) => acc + (parseFloat(curr.total_hours) || 0), 0);
            // Count unique days worked (not total records)
            const uniqueDates = [...new Set(data.map(record => record.date))];
            const daysWorked = uniqueDates.length;
            const avgHours = daysWorked > 0 ? (totalHours / daysWorked) : 0;

            let performance = 'Good';
            let performanceStatus = 'good';

            if (avgHours >= 8) {
                performance = 'Outstanding';
                performanceStatus = 'outstanding';
            } else if (avgHours < 6) {
                performance = 'Needs Improvement';
                performanceStatus = 'needs-improvement';
            }

            const { data: empData, error: empError } = await supabase
                .from('employees')
                .select('created_at')
                .eq('id', user.id)
                .single();

            if (empError) throw empError;

            const joinedDate = new Date(empData.created_at);
            const today = new Date();
            const businessDays = countBusinessDays(joinedDate, today);

            const attendanceRate = businessDays > 0 ? (daysWorked / businessDays) * 100 : 0;

            let consistency = 'Good';
            let consistencyStatus = 'good';

            if (attendanceRate >= 90) {
                consistency = 'Outstanding';
                consistencyStatus = 'outstanding';
            } else if (attendanceRate < 75) {
                consistency = 'Needs Attention';
                consistencyStatus = 'needs-attention';
            }

            setStats({
                totalHours: formatDecimalHours(totalHours),
                daysWorked: daysWorked,
                avgHours: avgHours.toFixed(1),
                performance,
                performanceStatus,
                attendanceRate: attendanceRate.toFixed(0),
                consistency,
                consistencyStatus
            });
        } catch (error) {
            console.error('Error fetching stats:', error);
        }
    };

    const countBusinessDays = (startDate, endDate) => {
        let count = 0;
        const curDate = new Date(startDate.getTime());
        while (curDate <= endDate) {
            const dayOfWeek = curDate.getDay();
            if (dayOfWeek !== 0 && dayOfWeek !== 6) count++;
            curDate.setDate(curDate.getDate() + 1);
        }
        return count;
    };

    const getStatusColorClass = (status) => {
        switch (status) {
            case 'outstanding': return 'green';
            case 'needs-improvement':
            case 'needs-attention': return 'red';
            default: return 'blue';
        }
    };

    return (
        <Layout>
            <div className="profile-container">

                {/* Header Section */}
                <div className="profile-header-card group glass-card">
                    <div className="header-content">
                        <div className="avatar-container group/avatar">
                            <label htmlFor="avatar-upload" className="avatar-frame cursor-pointer relative block">
                                <div className="avatar-image">
                                    <div className="avatar-shine"></div>
                                    {user?.avatar_url ? (
                                        <img src={user.avatar_url} alt="Profile" className="profile-img" />
                                    ) : (
                                        user?.name?.charAt(0)
                                    )}
                                </div>
                                <div className="avatar-edit-overlay">
                                    {uploading ? (
                                        <Loader2 className="h-6 w-6 animate-spin text-white" />
                                    ) : (
                                        <>
                                            <Camera className="h-6 w-6 text-white" />
                                            <span className="avatar-edit-text">Change Photo</span>
                                        </>
                                    )}
                                </div>
                            </label>
                            <input 
                                type="file" 
                                id="avatar-upload" 
                                accept="image/*" 
                                onChange={handleAvatarUpload} 
                                disabled={uploading}
                                className="hidden-file-input"
                            />
                            <div className="award-badge">
                                <Award className="h-5 w-5 fill-current" />
                            </div>
                        </div>

                        <div className="profile-info">
                            <h1 className="user-name">{user?.name}</h1>
                            <div className="badges-row">
                                <span className="info-badge badge-role">
                                    <Briefcase className="h-4 w-4" /> {user?.job_role}
                                </span>
                                <span className="info-badge badge-time">
                                    <Clock className="h-4 w-4" /> {stats.daysWorked} Days at Work
                                </span>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="profile-grid">

                    {/* Left Column - Info Cards */}
                    <div className="sidebar-col">
                        <div className="detail-card glass-card">
                            <div className="card-glow"></div>

                            <h3 className="detail-header">
                                <span className="icon-box"><User className="h-5 w-5" /></span>
                                Personal Details
                            </h3>

                            <div className="details-list">
                                <div className="detail-item group">
                                    <div className="detail-icon">
                                        <Hash className="h-6 w-6" />
                                    </div>
                                    <div>
                                        <p className="detail-label">Employee ID</p>
                                        <p className="detail-value">{user?.employee_id}</p>
                                    </div>
                                </div>

                                <div className="detail-divider"></div>

                                <div className="detail-item group">
                                    <div className="detail-icon purple">
                                        <Shield className="h-6 w-6" />
                                    </div>
                                    <div>
                                        <p className="detail-label">Role Level</p>
                                        <p className="detail-value uppercase">{user?.role}</p>
                                    </div>
                                </div>


                            </div>
                        </div>
                    </div>

                    {/* Right Column - Content */}
                    <div className="main-col">
                        <div className="stats-container animate-slide-up">
                            <div className="stats-grid">
                                <div className="stat-card blue group glass-card">
                                    <div className="stat-bg-icon">
                                        <Clock className="w-32 h-32" />
                                    </div>

                                    <div className="stat-content">
                                        <div className="stat-header-icon">
                                            <Clock className="h-6 w-6" />
                                        </div>
                                        <h3 className="stat-value">{stats.totalHours}</h3>
                                        <p className="stat-title">Total Hours Worked</p>
                                    </div>
                                </div>

                                <div className="stat-card purple group glass-card">
                                    <div className="stat-bg-icon">
                                        <Calendar className="w-32 h-32" />
                                    </div>

                                    <div className="stat-content">
                                        <div className="stat-header-icon">
                                            <Calendar className="h-6 w-6" />
                                        </div>
                                        <h3 className="stat-value">{stats.daysWorked}</h3>
                                        <p className="stat-title">Days Present</p>
                                    </div>
                                </div>
                            </div>

                            <div className="performance-card group glass-card">
                                <div className="performance-bg"></div>
                                <h3 className="performance-title">
                                    <Award className="h-6 w-6 text-yellow-500" /> Performance Summary
                                </h3>

                                <div className="performance-grid">
                                    <div>
                                        <div className="metric-header">
                                            <span className="metric-label">Attendance Consistency</span>
                                            <span className={`metric-value ${stats.consistencyStatus}`}>{stats.consistency}</span>
                                        </div>
                                        <div className="progress-track">
                                            <div
                                                className={`progress-bar ${getStatusColorClass(stats.consistencyStatus)}`}
                                                style={{ width: `${stats.attendanceRate}%` }}
                                            >
                                                <div className="shim"></div>
                                            </div>
                                        </div>
                                    </div>
                                    <div>
                                        <div className="metric-header">
                                            <span className="metric-label">Avg. Daily Hours</span>
                                            <span className={`metric-value ${stats.performanceStatus}`}>{stats.avgHours} hrs ({stats.performance})</span>
                                        </div>
                                        <div className="progress-track">
                                            <div
                                                className={`progress-bar ${getStatusColorClass(stats.performanceStatus)}`}
                                                style={{ width: `${Math.min((stats.avgHours / 9) * 100, 100)}%` }}
                                            >
                                                <div className="shim"></div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </Layout>
    );
}
