
/**
 * Aggregates attendance records by date for a specific employee.
 * Useful for displaying reports and history where multiple check-ins on the same day
 * should be shown as a single logical entry.
 */
export const aggregateAttendanceByDate = (records) => {
    const aggregated = {};

    records.forEach(record => {
        const key = record.date;
        if (!aggregated[key]) {
            aggregated[key] = {
                ...record,
                total_hours: 0,
                // Initialize earliest check-in and latest check-out
                check_in_time: record.check_in_time,
                check_out_time: record.check_out_time,
            };
        }

        // Update to earliest check-in
        if (record.check_in_time && (!aggregated[key].check_in_time || new Date(record.check_in_time) < new Date(aggregated[key].check_in_time))) {
            aggregated[key].check_in_time = record.check_in_time;
        }

        // Update to latest check-out
        if (record.check_out_time) {
            if (!aggregated[key].check_out_time || new Date(record.check_out_time) > new Date(aggregated[key].check_out_time)) {
                aggregated[key].check_out_time = record.check_out_time;
            }
        } else {
            // If any record of the day has no check-out, the day is still 'working' or 'pending'
            aggregated[key].check_out_time = null;
            aggregated[key].status = record.status;
        }

        // Sum total hours
        aggregated[key].total_hours += parseFloat(record.total_hours || 0);
    });

    return Object.values(aggregated).map(item => ({
        ...item,
        total_hours: parseFloat(item.total_hours.toFixed(2))
    }));
};

/**
 * Aggregates attendance records by employee AND date.
 * Useful for admin reports.
 */
export const aggregateAttendanceByEmployeeAndDate = (records) => {
    const aggregated = {};

    records.forEach(record => {
        const key = `${record.employee_id}-${record.date}`;
        if (!aggregated[key]) {
            aggregated[key] = {
                ...record,
                total_hours: 0,
                check_in_time: record.check_in_time,
                check_out_time: record.check_out_time,
            };
        }

        if (record.check_in_time && (!aggregated[key].check_in_time || new Date(record.check_in_time) < new Date(aggregated[key].check_in_time))) {
            aggregated[key].check_in_time = record.check_in_time;
        }

        if (record.check_out_time) {
            if (!aggregated[key].check_out_time || new Date(record.check_out_time) > new Date(aggregated[key].check_out_time)) {
                aggregated[key].check_out_time = record.check_out_time;
            }
        } else {
            aggregated[key].check_out_time = null;
            aggregated[key].status = record.status;
        }

        aggregated[key].total_hours += parseFloat(record.total_hours || 0);
    });

    return Object.values(aggregated).map(item => ({
        ...item,
        total_hours: parseFloat(item.total_hours.toFixed(2))
    }));
};
