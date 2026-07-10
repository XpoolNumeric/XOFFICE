// ============================================
// SUPABASE CONNECTION TEST
// ============================================
// This file helps you test if Supabase is working correctly
// Run this in browser console after fixing RLS policies
// ============================================

import { supabase } from './src/lib/supabase';

// Test 1: Check Supabase connection
export async function testConnection() {
    console.log('🔍 Testing Supabase connection...');

    try {
        const { data, error } = await supabase
            .from('employees')
            .select('count')
            .limit(1);

        if (error) {
            console.error('❌ Connection failed:', error);
            return false;
        }

        console.log('✅ Supabase connected successfully!');
        return true;
    } catch (err) {
        console.error('❌ Connection error:', err);
        return false;
    }
}

// Test 2: Check if we can read employees
export async function testReadEmployees() {
    console.log('🔍 Testing employee read access...');

    try {
        const { data, error } = await supabase
            .from('employees')
            .select('*')
            .limit(5);

        if (error) {
            console.error('❌ Read failed:', error);
            return false;
        }

        console.log('✅ Employees read successful:', data);
        return true;
    } catch (err) {
        console.error('❌ Read error:', err);
        return false;
    }
}

// Test 3: Check if we can read attendance
export async function testReadAttendance() {
    console.log('🔍 Testing attendance read access...');

    try {
        const { data, error } = await supabase
            .from('attendance')
            .select('*')
            .limit(5);

        if (error) {
            console.error('❌ Read failed:', error);
            return false;
        }

        console.log('✅ Attendance read successful:', data);
        return true;
    } catch (err) {
        console.error('❌ Read error:', err);
        return false;
    }
}

// Test 4: Test insert (with a dummy employee ID)
export async function testInsertAttendance(employeeId) {
    console.log('🔍 Testing attendance insert...');

    if (!employeeId) {
        console.error('❌ Please provide an employee ID');
        return false;
    }

    try {
        const testData = {
            employee_id: employeeId,
            check_in_time: new Date().toISOString(),
            status: 'working',
            date: new Date().toISOString().split('T')[0]
        };

        console.log('📤 Inserting test data:', testData);

        const { data, error } = await supabase
            .from('attendance')
            .insert([testData])
            .select()
            .single();

        if (error) {
            console.error('❌ Insert failed:', error);
            return false;
        }

        console.log('✅ Insert successful:', data);

        // Clean up - delete the test record
        await supabase
            .from('attendance')
            .delete()
            .eq('id', data.id);

        console.log('🧹 Test record cleaned up');
        return true;
    } catch (err) {
        console.error('❌ Insert error:', err);
        return false;
    }
}

// Run all tests
export async function runAllTests(employeeId) {
    console.log('🚀 Starting Supabase tests...\n');

    const results = {
        connection: await testConnection(),
        readEmployees: await testReadEmployees(),
        readAttendance: await testReadAttendance(),
        insertAttendance: employeeId ? await testInsertAttendance(employeeId) : null
    };

    console.log('\n📊 Test Results:', results);

    const allPassed = Object.values(results).every(r => r === true || r === null);

    if (allPassed) {
        console.log('✅ All tests passed! Your Supabase is configured correctly.');
    } else {
        console.log('❌ Some tests failed. Check the errors above.');
    }

    return results;
}

// Usage in browser console:
// 1. First get an employee ID:
//    const { data } = await supabase.from('employees').select('id').limit(1).single();
//    console.log(data.id);
//
// 2. Then run tests:
//    await runAllTests('paste-employee-id-here');
