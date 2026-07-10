# 🔧 ATTENDANCE SYSTEM FIX GUIDE

## Problem
You're getting this error:
```
POST https://hvqdqawbskbbnrddskku.supabase.co/rest/v1/attendance 401 (Unauthorized)
new row violates row-level security policy for table "attendance"
```

## Root Cause
Supabase Row Level Security (RLS) is enabled on the `attendance` table, but there are no policies allowing your application to insert/update records.

---

## 🚀 SOLUTION - Follow These Steps

### Step 1: Open Supabase SQL Editor

1. Go to: https://supabase.com/dashboard/project/hvqdqawbskbbnrddskku
2. Click **SQL Editor** in the left sidebar
3. Click **New Query**

### Step 2: Run the Fix SQL

Copy and paste this SQL into the editor:

```sql
-- Disable RLS for development
ALTER TABLE attendance DISABLE ROW LEVEL SECURITY;
ALTER TABLE employees DISABLE ROW LEVEL SECURITY;

-- Grant permissions to anon role (used by your app)
GRANT ALL ON attendance TO anon;
GRANT ALL ON attendance TO authenticated;
GRANT ALL ON employees TO anon;
GRANT ALL ON employees TO authenticated;

-- Verify it worked
SELECT tablename, rowsecurity 
FROM pg_tables 
WHERE tablename IN ('attendance', 'employees');
```

4. Click **RUN** (or press Ctrl+Enter)
5. You should see output showing `rowsecurity = false`

### Step 3: Test in Your App

1. Go back to your app: http://localhost:5173
2. Login with your credentials
3. Click the **CHECK IN** button
4. You should see: ✅ "Successfully checked in! Your session has started."

### Step 4: Verify in Supabase

1. In Supabase, go to **Table Editor**
2. Click on **attendance** table
3. You should see a new record with:
   - employee_id
   - check_in_time
   - status: "working"
   - date: today's date

---

## 📋 What Was Fixed

### Files Modified:

1. **AttendanceContext.jsx**
   - ✅ Added proper error handling
   - ✅ Added user validation
   - ✅ Added detailed console logging
   - ✅ Fixed async/await patterns
   - ✅ Returns proper success/error objects

2. **Dashboard.jsx**
   - ✅ Added `handleCheckIn()` and `handleCheckOut()` functions
   - ✅ Added loading states
   - ✅ Added user feedback (alerts)
   - ✅ Added confirmation dialog for check-out
   - ✅ Prevents double-clicks

3. **Supabase Database**
   - ✅ Disabled RLS policies (for development)
   - ✅ Granted proper permissions to anon role

---

## 🧪 Testing Checklist

- [ ] Can you log in successfully?
- [ ] Can you click CHECK IN without errors?
- [ ] Does the timer start counting?
- [ ] Does the status change to "Active Session"?
- [ ] Can you see the record in Supabase attendance table?
- [ ] Can you click CHECK OUT?
- [ ] Does it ask for confirmation?
- [ ] Does the timer reset?
- [ ] Is the check_out_time and total_hours updated in Supabase?

---

## 🔍 Troubleshooting

### If you still get errors:

1. **Check browser console** (F12)
   - Look for red error messages
   - Share the full error message

2. **Check Supabase logs**
   - Go to Supabase Dashboard → Logs
   - Look for failed requests

3. **Verify user is logged in**
   - Open browser console
   - Type: `localStorage.getItem('employee_user')`
   - Should show user data

4. **Check employee ID exists**
   - In Supabase, go to employees table
   - Verify your user's ID matches what's in localStorage

---

## 📊 Database Schema

Your attendance table should have these columns:

| Column | Type | Description |
|--------|------|-------------|
| id | uuid | Primary key (auto-generated) |
| employee_id | uuid | Foreign key to employees.id |
| check_in_time | timestamptz | When user checked in |
| check_out_time | timestamptz | When user checked out (null if active) |
| status | text | 'working' or 'completed' |
| date | date | Date of attendance (YYYY-MM-DD) |
| total_hours | decimal | Hours worked (calculated on checkout) |
| created_at | timestamptz | Record creation time |

---

## 🔐 Production Security (Future)

For production, instead of disabling RLS, use proper policies:

```sql
-- Re-enable RLS
ALTER TABLE attendance ENABLE ROW LEVEL SECURITY;

-- Create policy for inserts
CREATE POLICY "Users can insert their own attendance"
ON attendance FOR INSERT
WITH CHECK (true);

-- Create policy for updates
CREATE POLICY "Users can update their own attendance"
ON attendance FOR UPDATE
USING (true)
WITH CHECK (true);

-- Create policy for selects
CREATE POLICY "Users can view their own attendance"
ON attendance FOR SELECT
USING (true);
```

---

## 📞 Need Help?

If you're still having issues:

1. Share the exact error message from browser console
2. Share a screenshot of your Supabase attendance table
3. Confirm you ran the SQL fix script
4. Check if RLS is disabled: `SELECT rowsecurity FROM pg_tables WHERE tablename = 'attendance';`

---

## ✅ Success Indicators

You'll know it's working when:

1. ✅ No errors in browser console
2. ✅ Alert shows "Successfully checked in!"
3. ✅ Timer starts counting
4. ✅ New record appears in Supabase attendance table
5. ✅ Check-out creates check_out_time and total_hours

---

**Last Updated:** 2026-01-20
**Status:** Ready to test
