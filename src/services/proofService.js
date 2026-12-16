import { supabase } from '../lib/supabase';
import { cachedFetch, invalidateCache } from '../utils/queryCache';

export const PROOF_STORAGE_BUCKET = 'avatars';
export const PROOF_FOLDER_PREFIX = 'proofs';

export const PROOF_CATEGORIES = [
    'Aadhaar / ID Proof',
    'Educational Certificate',
    'Offer / Employment Document',
    'PAN Card / Tax Proof',
    'Experience / Relieving Letter',
    'Other',
];

/**
 * Hex-encode a proof category label so special characters stay storage-path safe.
 */
export const toHex = (str) => {
    return Array.from(new TextEncoder().encode(str))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
};

/**
 * Decode a hex-encoded proof category label back into readable text.
 */
export const fromHex = (hex) => {
    try {
        const matches = hex.match(/.{1,2}/g);
        if (!matches) return hex;
        const bytes = matches.map((byte) => parseInt(byte, 16));
        return new TextDecoder().decode(new Uint8Array(bytes));
    } catch {
        return hex;
    }
};

/**
 * Map a Supabase Storage object entry inside proofs/<employeeId>/ to UI document metadata.
 */
export const parseProofStorageItem = (employeeId, item) => {
    const parts = (item.name || '').split('_');
    const ts = Number(parts[0]) || (item.created_at ? new Date(item.created_at).getTime() : Date.now());
    const hexLabel = parts[1] || '';
    const originalName = parts.slice(2).join('_') || item.name;
    const docType = hexLabel ? fromHex(hexLabel) : 'Document';
    const uploadedAt = new Date(ts).toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
    });

    const storagePath = `${PROOF_FOLDER_PREFIX}/${employeeId}/${item.name}`;
    const { data: { publicUrl } } = supabase.storage
        .from(PROOF_STORAGE_BUCKET)
        .getPublicUrl(storagePath);

    return {
        id: item.id || item.name,
        fileName: item.name,
        storagePath,
        docType: docType || 'Company Document',
        originalName,
        uploadedAt,
        timestamp: ts,
        size: item.metadata?.size,
        url: publicUrl,
    };
};

/**
 * List proof documents stored under avatars/proofs/<employeeId> sorted newest first.
 */
export const listEmployeeProofs = async (employeeId, { forceRefresh = false } = {}) => {
    if (!employeeId) return [];

    return cachedFetch(
        `proof_list_${employeeId}`,
        async () => {
            const { data, error } = await supabase.storage
                .from(PROOF_STORAGE_BUCKET)
                .list(`${PROOF_FOLDER_PREFIX}/${employeeId}`, {
                    sortBy: { column: 'created_at', order: 'desc' },
                });

            if (error) throw error;

            const parsedDocs = (data || [])
                .filter((item) => item.name && item.name !== '.emptyFolderPlaceholder')
                .map((item) => parseProofStorageItem(employeeId, item));

            parsedDocs.sort((a, b) => {
                const timeA = parseInt(a.fileName.split('_')[0], 10) || a.timestamp || 0;
                const timeB = parseInt(b.fileName.split('_')[0], 10) || b.timestamp || 0;
                return timeB - timeA;
            });

            return parsedDocs;
        },
        { ttlMs: 15000, forceRefresh }
    );
};

/**
 * Fetch proof counts across a list of employees with bounded concurrency and short TTL caching.
 */
export const fetchEmployeeProofCounts = async (employeeIds = [], concurrency = 6, { forceRefresh = false } = {}) => {
    const counts = {};
    if (!Array.isArray(employeeIds) || employeeIds.length === 0) return counts;

    const sortedKey = [...employeeIds].sort().join(',');
    return cachedFetch(
        `proof_counts_${sortedKey}`,
        async () => {
            for (let i = 0; i < employeeIds.length; i += concurrency) {
                const chunk = employeeIds.slice(i, i + concurrency);
                const results = await Promise.allSettled(
                    chunk.map(async (empId) => {
                        const { data, error } = await supabase.storage
                            .from(PROOF_STORAGE_BUCKET)
                            .list(`${PROOF_FOLDER_PREFIX}/${empId}`, { limit: 100 });
                        if (error) return { empId, count: 0 };
                        const validCount = (data || []).filter(
                            (item) => item.name && item.name !== '.emptyFolderPlaceholder'
                        ).length;
                        return { empId, count: validCount };
                    })
                );

                results.forEach((res, idx) => {
                    const empId = chunk[idx];
                    counts[empId] = res.status === 'fulfilled' ? res.value.count : 0;
                });
            }

            return counts;
        },
        { ttlMs: 20000, forceRefresh }
    );
};

/**
 * Upload a proof document into the target employee's proof folder.
 * Allowed for both the owning employee and administrators.
 */
export const uploadEmployeeProof = async ({ employeeId, file, category, customTitle = '' }) => {
    if (!employeeId) throw new Error('Employee ID is required to upload a document.');
    if (!file) throw new Error('Please choose a file to upload.');

    const finalTitle = category === 'Other'
        ? (customTitle.trim() || 'Other Document')
        : (category || 'Aadhaar / ID Proof');

    const cleanOriginalName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const hexCategory = toHex(finalTitle);
    const fileName = `${Date.now()}_${hexCategory}_${cleanOriginalName}`;
    const storagePath = `${PROOF_FOLDER_PREFIX}/${employeeId}/${fileName}`;

    const { error: uploadError } = await supabase.storage
        .from(PROOF_STORAGE_BUCKET)
        .upload(storagePath, file, {
            cacheControl: '3600',
            upsert: true,
        });

    if (uploadError) throw uploadError;

    invalidateCache(`proof_list_${employeeId}`);
    invalidateCache('proof_counts_');
    return { fileName, storagePath, docType: finalTitle };
};

/**
 * Delete an employee's proof document. Strictly restricted to administrators.
 */
export const deleteEmployeeProof = async ({ employeeId, fileName, callerRole }) => {
    if ((callerRole || '').toLowerCase() !== 'admin') {
        throw new Error('Only administrators are permitted to delete employee proof documents.');
    }
    if (!employeeId || !fileName) {
        throw new Error('Missing document reference.');
    }

    const storagePath = `${PROOF_FOLDER_PREFIX}/${employeeId}/${fileName}`;
    const { error } = await supabase.storage
        .from(PROOF_STORAGE_BUCKET)
        .remove([storagePath]);

    if (error) throw error;
    invalidateCache(`proof_list_${employeeId}`);
    invalidateCache('proof_counts_');
    return true;
};

/**
 * Download a stored proof document cleanly in browser/WebView with fallback tab open.
 */
export const downloadProofDocument = async (doc) => {
    if (!doc?.url) return;
    try {
        const res = await fetch(doc.url);
        const blob = await res.blob();
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = doc.originalName || `${(doc.docType || 'document').replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(blobUrl);
    } catch (err) {
        console.error('Download error:', err);
        window.open(doc.url, '_blank');
    }
};
