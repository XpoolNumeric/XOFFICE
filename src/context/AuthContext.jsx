import { createContext, useContext, useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';

const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const storedUser = localStorage.getItem('employee_user');
        if (storedUser) {
            setUser(JSON.parse(storedUser));
        }
        setLoading(false);
    }, []);

    const login = async (employeeId, password) => {
        try {
            console.log('🔍 Attempting login with Employee ID:', employeeId);

            // Try both uppercase and original case
            const cleanEmployeeId = employeeId.trim();

            // First try with original case
            let { data, error } = await supabase
                .from('employees')
                .select('*')
                .eq('employee_id', cleanEmployeeId)
                .single();

            console.log('📊 First query result:', { data, error });

            // If not found with original case, try uppercase
            if (error?.code === 'PGRST116' || !data) {
                console.log('🔄 Trying uppercase version...');
                const uppercaseId = cleanEmployeeId.toUpperCase();

                ({ data, error } = await supabase
                    .from('employees')
                    .select('*')
                    .eq('employee_id', uppercaseId)
                    .single());

                console.log('📊 Second query result:', { data, error });
            }

            if (error) {
                console.error('❌ Supabase Error:', error);
                if (error.code === 'PGRST116') {
                    throw new Error('Invalid Employee ID');
                }
                throw new Error(`Database Error: ${error.message}`);
            }

            if (!data) {
                throw new Error('Invalid Employee ID');
            }

            console.log('✅ Employee found:', data.name);
            console.log('🔑 Stored password:', data.password);
            console.log('🔑 Entered password:', password);

            if (data.password !== password) {
                console.error('❌ Password mismatch');
                throw new Error('Invalid Password');
            }

            const userData = {
                id: data.id,
                employee_id: data.employee_id,
                name: data.name,
                job_role: data.job_role,
                role: data.role,
                email: data.email,
                avatar_url: data.avatar_url
            };

            console.log('✅ Login successful:', userData.name);
            setUser(userData);
            localStorage.setItem('employee_user', JSON.stringify(userData));
            return { success: true };
        } catch (err) {
            console.error('❌ Login Error:', err.message);
            return { success: false, error: err.message };
        }
    };

    const logout = () => {
        setUser(null);
        localStorage.removeItem('employee_user');
    };

    const updateUser = (updatedFields) => {
        setUser(prev => {
            const updatedUser = { ...prev, ...updatedFields };
            localStorage.setItem('employee_user', JSON.stringify(updatedUser));
            return updatedUser;
        });
    };

    return (
        <AuthContext.Provider value={{ user, login, logout, updateUser, loading }}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => useContext(AuthContext);