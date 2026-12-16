import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Code, Loader2, Plus, Sparkles, X } from 'lucide-react';
import Layout from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { fetchEmployeePublicProfile } from '../services/employeeDirectoryService';
import {
    fetchRemoteSkillsForEmployee,
    loadSkillsForEmployee,
    saveSkillsForEmployee,
    syncLocalSkillsIfNeeded,
} from '../utils/skillsStorage';
import './Profile.css';
import './ManageSkills.css';

const SUGGESTED_SKILLS = [
    'JavaScript',
    'TypeScript',
    'React',
    'Node.js',
    'Python',
    'Java',
    'HTML',
    'CSS',
    'SQL',
    'Git',
    'Docker',
    'Figma',
    'UI/UX',
    'AWS',
    'Flutter',
    'Excel',
];

export default function ManageSkills() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const { user, updateUser } = useAuth();
    const { success, error: toastError } = useToast();

    const isAdmin = (user?.role || '').toLowerCase() === 'admin';
    const queryEmpId = searchParams.get('employeeId');
    const isInspectingOther = Boolean(isAdmin && queryEmpId && queryEmpId !== user?.id);
    const backPath = isInspectingOther ? `/admin/employee-proofs/${queryEmpId}` : '/profile';

    const [targetEmployee, setTargetEmployee] = useState(null);
    const [loadingTarget, setLoadingTarget] = useState(isInspectingOther);
    const [skills, setSkills] = useState([]);
    const [newSkillText, setNewSkillText] = useState('');
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        let cancelled = false;

        if (!isInspectingOther) {
            setTargetEmployee(user);
            setSkills(loadSkillsForEmployee(user));
            setLoadingTarget(false);

            if (user?.id) {
                (async () => {
                    try {
                        const synced = await syncLocalSkillsIfNeeded(user, user.id);
                        const resolved = synced && synced.length > 0
                            ? synced
                            : await fetchRemoteSkillsForEmployee(user.id, { emp: user, forceRefresh: true });
                        if (!cancelled && Array.isArray(resolved)) {
                            setSkills(resolved);
                        }
                    } catch (err) {
                        console.warn('Own skills hydration warning:', err?.message || err);
                    }
                })();
            }
            return () => {
                cancelled = true;
            };
        }

        const loadTarget = async () => {
            setLoadingTarget(true);
            try {
                const emp = await fetchEmployeePublicProfile(queryEmpId, { forceRefresh: true });
                const resolvedSkills = await fetchRemoteSkillsForEmployee(queryEmpId, {
                    emp,
                    forceRefresh: true,
                });
                if (!cancelled) {
                    setTargetEmployee(emp ? { ...emp, skills: resolvedSkills } : emp);
                    setSkills(Array.isArray(resolvedSkills) ? resolvedSkills : loadSkillsForEmployee(emp));
                }
            } catch (err) {
                console.error('Failed to load employee skills:', err);
                if (!cancelled) {
                    toastError('Unable to load employee skills.');
                }
            } finally {
                if (!cancelled) setLoadingTarget(false);
            }
        };

        loadTarget();
        return () => {
            cancelled = true;
        };
    }, [isInspectingOther, queryEmpId, user, toastError]);

    const persistUpdatedSkills = async (updatedSkills) => {
        const targetId = isInspectingOther ? queryEmpId : user?.id;
        if (!targetId) return;
        setSaving(true);
        try {
            await saveSkillsForEmployee({
                employeeId: targetId,
                updatedSkills,
                actorEmployeeId: user?.id || targetId,
                isOwnProfile: !isInspectingOther,
                updateUser,
                onRemoteSync: (nextList) => {
                    setTargetEmployee((prev) => (prev ? { ...prev, skills: nextList } : prev));
                },
            });
        } finally {
            setSaving(false);
        }
    };

    const handleAddSkill = async (customText) => {
        const text = (customText ?? newSkillText).trim();
        if (!text) return;
        if (skills.some((s) => s.toLowerCase() === text.toLowerCase())) {
            toastError('Skill already added', 'Duplicate Skill');
            return;
        }
        const updated = [...skills, text];
        setSkills(updated);
        if (!customText) setNewSkillText('');
        await persistUpdatedSkills(updated);
        success(`Skill "${text}" added!`, 'Skills Updated');
    };

    const handleRemoveSkill = async (skillToRemove) => {
        const updated = skills.filter((s) => s !== skillToRemove);
        setSkills(updated);
        await persistUpdatedSkills(updated);
        success(`Skill "${skillToRemove}" removed`, 'Skills Updated');
    };

    const remainingSuggestions = SUGGESTED_SKILLS.filter(
        (item) => !skills.some((s) => s.toLowerCase() === item.toLowerCase())
    );

    return (
        <Layout>
            <div className="prof-page-container manage-skills-page">
                {/* Top Navigation Back to Profile */}
                <div className="prof-dedicated-header">
                    <button
                        type="button"
                        onClick={() => navigate(backPath)}
                        className="prof-back-btn skills-back-btn"
                    >
                        <ArrowLeft size={18} />
                        <span>Back to Profile</span>
                    </button>

                    <div className="prof-dedicated-title-box">
                        <div className="manage-skills-heading-row">
                            <div className="prof-section-icon-box indigo">
                                <Code size={18} />
                            </div>
                            <div>
                                <h1 className="prof-dedicated-title">
                                    {isInspectingOther && targetEmployee?.name
                                        ? `Manage Skills — ${targetEmployee.name}`
                                        : 'Manage Professional Skills'}
                                </h1>
                                <p className="prof-dedicated-sub">
                                    Add new technical competencies or remove existing skills from your profile.
                                </p>
                            </div>
                        </div>
                    </div>
                </div>

                {loadingTarget ? (
                    <div className="prof-card manage-skills-card manage-skills-loading">
                        <Loader2 size={24} className="animate-spin text-amber-500" />
                        <span>Loading skills...</span>
                    </div>
                ) : (
                    <>
                        {/* Add New Skill Card */}
                        <section className="prof-card manage-skills-card">
                            <div className="manage-skills-card-head">
                                <h2 className="prof-section-title">Add Skill</h2>
                                <p className="prof-section-subtitle">
                                    Type a skill name below and press Add to include it in your profile
                                </p>
                            </div>

                            <form
                                className="manage-skills-input-row"
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    handleAddSkill();
                                }}
                            >
                                <input
                                    id="manage-skill-input"
                                    type="text"
                                    className="manage-skills-input"
                                    placeholder="Enter skill (e.g. React, Python, Docker)..."
                                    value={newSkillText}
                                    onChange={(e) => setNewSkillText(e.target.value)}
                                    maxLength={48}
                                    autoComplete="off"
                                />
                                <button
                                    type="submit"
                                    className="manage-skills-add-btn"
                                    disabled={!newSkillText.trim() || saving}
                                >
                                    <Plus size={16} />
                                    <span>Add Skill</span>
                                </button>
                            </form>

                            {remainingSuggestions.length > 0 && (
                                <div className="manage-skills-suggestions-block">
                                    <div className="manage-skills-suggest-label">
                                        <Sparkles size={13} />
                                        <span>Quick Suggestions</span>
                                    </div>
                                    <div className="manage-skills-suggest-list">
                                        {remainingSuggestions.map((item) => (
                                            <button
                                                key={item}
                                                type="button"
                                                onClick={() => handleAddSkill(item)}
                                                className="manage-skills-suggest-chip"
                                                disabled={saving}
                                            >
                                                <Plus size={12} />
                                                <span>{item}</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </section>

                        {/* Current Skills List with Remove Buttons */}
                        <section className="prof-card manage-skills-card">
                            <div className="prof-section-header">
                                <div className="prof-section-header-left">
                                    <div className="prof-section-icon-box indigo">
                                        <Code size={18} />
                                    </div>
                                    <div>
                                        <h2 className="prof-section-title">
                                            Current Skills ({skills.length})
                                        </h2>
                                        <p className="prof-section-subtitle">
                                            Tap the remove icon next to any skill to delete it
                                        </p>
                                    </div>
                                </div>
                            </div>

                            {skills.length === 0 ? (
                                <div className="manage-skills-empty">
                                    <Code size={28} />
                                    <p>No skills added yet</p>
                                    <span>Add your first skill above to display it on My Profile.</span>
                                </div>
                            ) : (
                                <div className="manage-skills-chips-wrap">
                                    {skills.map((skill) => (
                                        <span key={skill} className="manage-skill-chip">
                                            <span>{skill}</span>
                                            <button
                                                type="button"
                                                onClick={() => handleRemoveSkill(skill)}
                                                className="manage-skill-remove-btn"
                                                aria-label={`Remove ${skill}`}
                                                title={`Remove ${skill}`}
                                                disabled={saving}
                                            >
                                                <X size={14} />
                                            </button>
                                        </span>
                                    ))}
                                </div>
                            )}
                        </section>
                    </>
                )}
            </div>
        </Layout>
    );
}
