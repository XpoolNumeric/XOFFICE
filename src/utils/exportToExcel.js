import { formatLocalDate } from './dateUtils';

const loadXlsx = async () => import('xlsx');

const loadPdfDeps = async () => {
    const [{ jsPDF }, autoTableMod] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
    ]);
    return {
        jsPDF,
        autoTable: autoTableMod?.default || autoTableMod?.autoTable || autoTableMod,
    };
};

const renderAutoTable = (targetDoc, options, autoTableFn) => {
    if (typeof autoTableFn === 'function') {
        return autoTableFn(targetDoc, options);
    }
    if (autoTableFn && typeof autoTableFn.default === 'function') {
        return autoTableFn.default(targetDoc, options);
    }
    if (typeof targetDoc.autoTable === 'function') {
        return targetDoc.autoTable(options);
    }
    throw new Error('autoTable library function is not loaded');
};

/**
 * Format hours helper
 */
const formatHours = (hours) => {
    if (hours === null || hours === undefined || isNaN(hours)) {
        return '0h 00m';
    }
    const numValue = parseFloat(hours);
    if (isNaN(numValue)) {
        return '0h 00m';
    }
    const h = Math.floor(numValue);
    const m = Math.round((numValue - h) * 60);
    return `${h}h ${m.toString().padStart(2, '0')}m`;
};

/**
 * Save and Share mobile file helper using Capacitor Filesystem and Share plugins
 */
const saveAndShareMobileFile = async (base64Data, filename) => {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');

    // 1. Create subdirectory 'Xoffice Documents' under Documents folder
    try {
        await Filesystem.mkdir({
            path: 'Xoffice Documents',
            directory: Directory.Documents,
            recursive: true
        });
    } catch {
        // Folder may already exist
    }

    // 2. Write file
    const writeResult = await Filesystem.writeFile({
        path: `Xoffice Documents/${filename}`,
        data: base64Data,
        directory: Directory.Documents
    });

    // 3. Share the file natively so it is easy to view, open, or save
    await Share.share({
        title: filename,
        text: 'Xoffice Exported Document',
        url: writeResult.uri,
        dialogTitle: 'Open or Share Document'
    });

    alert(`✅ Document saved successfully inside: Documents/Xoffice Documents/${filename}`);
};

/**
 * Export attendance data to Excel file
 */
export const exportToExcel = async (data, filename, sheetName = 'Attendance') => {
    if (!data || data.length === 0) {
        alert('No data to export');
        return;
    }

    const XLSX = await loadXlsx();

    const formattedData = data.map(record => ({
        'Employee Name': record.employees?.name || record.name || 'Unknown',
        'Employee ID': record.employees?.employee_id || record.employee_id || '-',
        'Job Role': record.employees?.job_role || record.job_role || '-',
        'Date': record.date ? new Date(record.date).toLocaleDateString() : '-',
        'Check In': record.check_in_time
            ? new Date(record.check_in_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : '-',
        'Check Out': record.check_out_time
            ? new Date(record.check_out_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : '-',
        'Total Hours': formatHours(record.total_hours),
        'Status': record.status || '-'
    }));

    const worksheet = XLSX.utils.json_to_sheet(formattedData);
    
    worksheet['!cols'] = [
        { wch: 20 }, // Employee Name
        { wch: 15 }, // Employee ID
        { wch: 18 }, // Job Role
        { wch: 12 }, // Date
        { wch: 10 }, // Check In
        { wch: 10 }, // Check Out
        { wch: 12 }, // Total Hours
        { wch: 12 }  // Status
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);

    if (window.Capacitor?.isNativePlatform()) {
        try {
            const base64Content = XLSX.write(workbook, { bookType: 'xlsx', type: 'base64' });
            await saveAndShareMobileFile(base64Content, `${filename}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        } catch (error) {
            console.error('Mobile Excel export error, falling back to browser download:', error);
            XLSX.writeFile(workbook, `${filename}.xlsx`);
        }
    } else {
        XLSX.writeFile(workbook, `${filename}.xlsx`);
    }
};

/**
 * Export attendance data to PDF report
 */
export const exportToPDF = async (data, filename, reportTitle = 'Attendance Report') => {
    if (!data || data.length === 0) {
        alert('No data to export');
        return;
    }

    const { jsPDF, autoTable: autoTableFn } = await loadPdfDeps();
    const doc = new jsPDF();
    
    // Header title
    doc.setFontSize(18);
    doc.text('Xoffice Attendance Report', 14, 20);
    
    doc.setFontSize(10);
    doc.text(`Report Type: ${reportTitle}`, 14, 27);
    doc.text(`Generated on: ${new Date().toLocaleString()}`, 14, 33);
    
    const headers = [['Employee Name', 'Employee ID', 'Job Role', 'Date', 'Check In', 'Check Out', 'Hours', 'Status']];
    
    const rows = data.map(record => [
        record.employees?.name || record.name || 'Unknown',
        record.employees?.employee_id || record.employee_id || '-',
        record.employees?.job_role || record.job_role || '-',
        record.date ? new Date(record.date).toLocaleDateString() : '-',
        record.check_in_time ? new Date(record.check_in_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-',
        record.check_out_time ? new Date(record.check_out_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-',
        formatHours(record.total_hours),
        record.status || '-'
    ]);
    
    renderAutoTable(doc, {
        head: headers,
        body: rows,
        startY: 38,
        theme: 'striped',
        headStyles: { fillColor: [245, 158, 11] }, // Xoffice Brand Amber Color
        styles: { fontSize: 8 },
        columnStyles: {
            0: { cellWidth: 35 },
            1: { cellWidth: 20 },
            2: { cellWidth: 25 },
            3: { cellWidth: 20 },
            4: { cellWidth: 20 },
            5: { cellWidth: 20 },
            6: { cellWidth: 20 },
            7: { cellWidth: 20 }
        }
    }, autoTableFn);

    if (window.Capacitor?.isNativePlatform()) {
        try {
            const pdfBase64 = doc.output('datauristring').split(',')[1];
            await saveAndShareMobileFile(pdfBase64, `${filename}.pdf`, 'application/pdf');
        } catch (error) {
            console.error('Mobile PDF export error, falling back to browser download:', error);
            doc.save(`${filename}.pdf`);
        }
    } else {
        doc.save(`${filename}.pdf`);
    }
};

/**
 * Get date range for different export periods
 */
export const getDateRange = (referenceDate, period) => {
    const date = new Date(referenceDate);
    let startDate, endDate;

    switch (period) {
        case 'daily':
            startDate = new Date(date);
            endDate = new Date(date);
            break;
        case 'weekly':
            endDate = new Date(date);
            startDate = new Date(date);
            startDate.setDate(date.getDate() - 6);
            break;
        case 'monthly':
            endDate = new Date(date);
            startDate = new Date(date);
            startDate.setDate(date.getDate() - 29);
            break;
        default:
            startDate = new Date(date);
            endDate = new Date(date);
    }

    return {
        startDate: formatLocalDate(startDate),
        endDate: formatLocalDate(endDate)
    };
};
