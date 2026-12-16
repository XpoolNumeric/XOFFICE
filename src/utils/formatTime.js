export const formatDecimalHours = (decimalHours) => {
    if (decimalHours === null || decimalHours === undefined || isNaN(decimalHours)) {
        return "0h 00m";
    }
    const hours = Math.floor(decimalHours);
    const minutes = Math.round((decimalHours - hours) * 60);
    return `${hours}h ${minutes.toString().padStart(2, '0')}m`;
};

/**
 * Formats a YYYY-MM-DD (or ISO) date into an Excel-safe CSV text formula (e.g. ="11-12-26")
 * so Microsoft Excel does not convert it to a wide numeric Date and render "########"
 * in default-width CSV columns.
 */
export const formatExcelSafeCsvDate = (dateInput) => {
    if (!dateInput) return '--';
    const raw = String(dateInput).split('T')[0].trim();
    const parts = raw.split('-');
    if (parts.length === 3) {
        const [yyyy, mm, dd] = parts;
        if (yyyy.length === 4 && mm && dd) {
            return `="${dd.padStart(2, '0')}-${mm.padStart(2, '0')}-${yyyy.slice(-2)}"`;
        }
    }
    const parsed = new Date(dateInput);
    if (!Number.isNaN(parsed.getTime())) {
        const dd = String(parsed.getDate()).padStart(2, '0');
        const mm = String(parsed.getMonth() + 1).padStart(2, '0');
        const yy = String(parsed.getFullYear()).slice(-2);
        return `="${dd}-${mm}-${yy}"`;
    }
    return raw || '--';
};
