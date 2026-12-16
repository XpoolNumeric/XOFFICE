import { supabase } from '../../lib/supabase';

/**
 * Parses message content payload safely.
 * Returns parsed object if valid JSON, otherwise wraps raw string in text object.
 */
export function parseMessageContent(rawContent) {
    if (!rawContent) return { text: '', type: 'text' };
    if (typeof rawContent === 'object') return rawContent;
    try {
        const parsed = JSON.parse(rawContent);
        if (typeof parsed === 'object' && parsed !== null) {
            return {
                text: '',
                type: 'text',
                reactions: {},
                read_by: [],
                ...parsed
            };
        }
        return { text: String(rawContent), type: 'text', reactions: {}, read_by: [] };
    } catch {
        return { text: String(rawContent), type: 'text', reactions: {}, read_by: [] };
    }
}

/**
 * Deterministic DM channel ID for two user UUIDs.
 * Example: dm_0a1b2c..._8e9f0a...
 */
export function getDmChannelId(userId1, userId2) {
    if (!userId1 || !userId2) return null;
    const sorted = [String(userId1), String(userId2)].sort();
    return `dm_${sorted[0]}_${sorted[1]}`;
}

/**
 * Extracts the partner's user ID from a DM channel ID
 */
export function getDmPartnerId(channelId, currentUserId) {
    if (!channelId || !channelId.startsWith('dm_')) return null;
    const parts = channelId.replace('dm_', '').split('_');
    if (parts.length !== 2) return null;
    return parts[0] === String(currentUserId) ? parts[1] : parts[0];
}

/**
 * Converts a File or Blob into a Base64 Data URL string
 */
export function fileToBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = (err) => reject(err);
        reader.readAsDataURL(file);
    });
}

/**
 * Upload chat media / documents / voice notes into Supabase 'avatars' public bucket
 * Falls back to Base64 Data URL if Supabase storage is unreachable or encounters errors.
 */
export async function uploadChatFile(file, folder = 'chat_docs') {
    if (!file) throw new Error('No file provided');

    // Safe extension extraction
    const originalName = file.name || (file.type?.startsWith('audio') ? `voice_${Date.now()}.webm` : `photo_${Date.now()}.jpg`);
    const ext = originalName.includes('.') ? originalName.split('.').pop().toLowerCase() : 'bin';
    const cleanFileName = originalName.replace(/[^a-zA-Z0-9.-]/g, '_');
    const path = `${folder}/${Date.now()}_${Math.random().toString(36).substring(2, 8)}_${cleanFileName}`;

    try {
        const { data, error } = await supabase.storage
            .from('avatars')
            .upload(path, file, {
                cacheControl: '3600',
                upsert: false,
                contentType: file.type || undefined
            });

        if (!error) {
            const { data: { publicUrl } } = supabase.storage
                .from('avatars')
                .getPublicUrl(path);

            if (publicUrl) {
                return {
                    publicUrl,
                    storagePath: path,
                    fileName: originalName,
                    fileSize: file.size || 0,
                    mimeType: file.type || 'application/octet-stream'
                };
            }
        }
        console.warn('Supabase storage upload returned error, applying Base64 fallback:', error);
    } catch (storageErr) {
        console.warn('Supabase storage upload exception, applying Base64 fallback:', storageErr);
    }

    // Safe Base64 Fallback so voice notes and camera photos NEVER fail to send
    try {
        const base64Url = await fileToBase64(file);
        return {
            publicUrl: base64Url,
            storagePath: null,
            fileName: originalName,
            fileSize: file.size || 0,
            mimeType: file.type || 'application/octet-stream'
        };
    } catch (b64Err) {
        console.error('Base64 encoding also failed:', b64Err);
        throw b64Err;
    }
}


/**
 * Format file sizes (e.g. 2.4 MB)
 */
export function formatBytes(bytes, decimals = 1) {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

/**
 * Date formatting for WhatsApp-style dividers
 */
export function getDateDivider(dateString) {
    if (!dateString) return '';
    const date = new Date(dateString);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    if (date.toDateString() === today.toDateString()) {
        return 'TODAY';
    }
    if (date.toDateString() === yesterday.toDateString()) {
        return 'YESTERDAY';
    }
    return date.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
    }).toUpperCase();
}

/**
 * Upload multiple chat files concurrently to Supabase Storage
 */
export async function uploadMultipleFiles(files, folder = 'chat_media') {
    if (!files || files.length === 0) return [];
    const uploadPromises = Array.from(files).map(f => uploadChatFile(f, folder));
    const results = await Promise.all(uploadPromises);
    return results.map(res => ({
        url: res.publicUrl,
        fileName: res.fileName,
        fileSize: res.fileSize,
        mimeType: res.mimeType
    }));
}

/**
 * Upload Group Icon to Supabase Storage
 */
export async function uploadGroupIcon(file, groupId) {
    if (!file) throw new Error('No image provided');
    const ext = file.name ? file.name.split('.').pop().toLowerCase() : 'png';
    const cleanFileName = `grp_${groupId || 'new'}_${Date.now()}.${ext}`;
    const path = `group_icons/${cleanFileName}`;

    const { data, error } = await supabase.storage
        .from('avatars')
        .upload(path, file, {
            cacheControl: '3600',
            upsert: true
        });

    if (error) {
        console.error('Error uploading group icon:', error);
        throw error;
    }

    const { data: { publicUrl } } = supabase.storage
        .from('avatars')
        .getPublicUrl(path);

    return { publicUrl, path };
}

/**
 * Categorize document file types with color badge and friendly label
 */
export function getDocumentMeta(fileName = '', mimeType = '') {
    const ext = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';
    
    if (ext === 'pdf' || mimeType.includes('pdf')) {
        return {
            ext: 'PDF',
            typeLabel: 'PDF Document',
            color: '#EF4444',
            bgColor: '#FEE2E2',
            iconType: 'pdf'
        };
    }
    if (['doc', 'docx'].includes(ext) || mimeType.includes('word') || mimeType.includes('wordprocessingml')) {
        return {
            ext: 'DOCX',
            typeLabel: 'Microsoft Word Document',
            color: '#2563EB',
            bgColor: '#DBEAFE',
            iconType: 'word'
        };
    }
    if (['xls', 'xlsx'].includes(ext) || mimeType.includes('sheet') || mimeType.includes('excel')) {
        return {
            ext: 'XLSX',
            typeLabel: 'Microsoft Excel Spreadsheet',
            color: '#10B981',
            bgColor: '#D1FAE5',
            iconType: 'excel'
        };
    }
    if (['ppt', 'pptx'].includes(ext) || mimeType.includes('presentation') || mimeType.includes('powerpoint')) {
        return {
            ext: 'PPTX',
            typeLabel: 'PowerPoint Presentation',
            color: '#F97316',
            bgColor: '#FFEDD5',
            iconType: 'ppt'
        };
    }
    if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext) || mimeType.includes('zip') || mimeType.includes('compressed')) {
        return {
            ext: 'ZIP',
            typeLabel: 'Compressed Archive',
            color: '#8B5CF6',
            bgColor: '#EDE9FE',
            iconType: 'archive'
        };
    }
    if (['txt', 'csv'].includes(ext) || mimeType.includes('text')) {
        return {
            ext: ext.toUpperCase() || 'TXT',
            typeLabel: ext === 'csv' ? 'CSV Spreadsheet' : 'Plain Text Document',
            color: '#64748B',
            bgColor: '#F1F5F9',
            iconType: 'text'
        };
    }

    return {
        ext: ext.toUpperCase() || 'FILE',
        typeLabel: 'Document File',
        color: '#0D9488',
        bgColor: '#CCFBF1',
        iconType: 'file'
    };
}

/**
 * WhatsApp style time (e.g., 10:45 AM or Yesterday or 18/09/26)
 */
export function formatConversationTime(dateString) {
    if (!dateString) return '';
    const date = new Date(dateString);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    if (date.toDateString() === today.toDateString()) {
        return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    if (date.toDateString() === yesterday.toDateString()) {
        return 'Yesterday';
    }
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

