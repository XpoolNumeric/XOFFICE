import { Capacitor, registerPlugin } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { Filesystem, Directory } from '@capacitor/filesystem';

const NativeFileOpener = registerPlugin('NativeFileOpener');

/**
 * Converts a Blob to a Base64 string for Capacitor Filesystem writing
 */
function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = reject;
        reader.onload = () => {
            const dataUrl = reader.result;
            const base64 = dataUrl.split(',')[1];
            resolve(base64);
        };
        reader.readAsDataURL(blob);
    });
}

/**
 * Get a safe file name with extension
 */
function getSafeFileName(url, fileName, defaultExt = 'bin') {
    if (fileName && fileName.trim()) {
        return fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    }
    try {
        const urlObj = new URL(url);
        const pathParts = urlObj.pathname.split('/');
        const lastPart = pathParts[pathParts.length - 1];
        if (lastPart && lastPart.includes('.')) {
            return decodeURIComponent(lastPart).replace(/[^a-zA-Z0-9._-]/g, '_');
        }
    } catch {
        // Ignore malformed URLs and generate fallback filename
    }
    return `file_${Date.now()}.${defaultExt}`;
}

/**
 * Resolves accurate MIME types for documents (PDF, PowerPoint, Word, Excel, etc.)
 */
export function resolveMimeType(fileName, mimeType) {
    if (fileName) {
        const lower = fileName.toLowerCase().trim();
        // PowerPoint
        if (lower.endsWith('.ppt')) return 'application/vnd.ms-powerpoint';
        if (lower.endsWith('.pptx')) return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
        if (lower.endsWith('.pps')) return 'application/vnd.ms-powerpoint';
        if (lower.endsWith('.ppsx')) return 'application/vnd.openxmlformats-officedocument.presentationml.slideshow';
        // Word
        if (lower.endsWith('.doc')) return 'application/msword';
        if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        // Excel
        if (lower.endsWith('.xls')) return 'application/vnd.ms-excel';
        if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        // PDF
        if (lower.endsWith('.pdf')) return 'application/pdf';
        // Text
        if (lower.endsWith('.txt')) return 'text/plain';
        if (lower.endsWith('.csv')) return 'text/csv';
        // Images
        if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
        if (lower.endsWith('.png')) return 'image/png';
        if (lower.endsWith('.webp')) return 'image/webp';
    }
    if (mimeType && mimeType !== 'application/octet-stream' && mimeType !== '*/*') {
        return mimeType;
    }
    return 'application/pdf';
}

/**
 * Opens a document (PDF, PPT, Word, etc.) directly in the user's phone's installed apps.
 * On Native Android (Capacitor), uses NativeFileOpener which triggers Android's
 * native Intent.ACTION_VIEW "Open with" chooser showing ONLY installed apps on the device
 * (Drive PDF Viewer, Microsoft PowerPoint/PPT, WPS Office, etc.) without opening Chrome.
 */
export async function openFileWithAppChooser({ url, fileName, mimeType }) {
    if (!url) return false;

    const safeName = getSafeFileName(url, fileName);
    const resolvedMime = resolveMimeType(safeName, mimeType);
    const isNative = Capacitor.isNativePlatform();

    // 1. NATIVE ANDROID / IOS PLATFORM (Direct Native Intent Action View Chooser)
    if (isNative) {
        try {
            await NativeFileOpener.openFile({
                url,
                fileName: safeName,
                mimeType: resolvedMime
            });
            return true;
        } catch (nativeErr) {
            console.warn('NativeFileOpener error, trying native cache share fallback:', nativeErr);

            // Fallback via Filesystem + Share if NativeFileOpener had an issue
            try {
                let localUri = null;
                const resp = await fetch(url, { mode: 'cors' });
                if (resp.ok) {
                    const blob = await resp.blob();
                    const base64Data = await blobToBase64(blob);
                    const writeRes = await Filesystem.writeFile({
                        path: safeName,
                        data: base64Data,
                        directory: Directory.Cache
                    });
                    localUri = writeRes.uri;
                }

                await Share.share({
                    title: safeName,
                    text: safeName,
                    url: localUri || url,
                    dialogTitle: 'Open with...'
                });
                return true;
            } catch (shareErr) {
                console.warn('Native share fallback error:', shareErr);
            }
        }
    }

    // 2. WEB SHARE API (Mobile Web / Chrome)
    if (typeof navigator !== 'undefined' && navigator.share) {
        try {
            const resp = await fetch(url);
            if (resp.ok) {
                const blob = await resp.blob();
                const resolvedMime = mimeType || blob.type || 'application/octet-stream';
                const file = new File([blob], safeName, { type: resolvedMime });

                if (navigator.canShare && navigator.canShare({ files: [file] })) {
                    await navigator.share({
                        files: [file],
                        title: safeName,
                        text: `Open ${safeName}`
                    });
                    return true;
                }
            }
        } catch (webShareErr) {
            if (webShareErr.name === 'AbortError') return true;
        }

        try {
            await navigator.share({
                title: safeName,
                text: `Open ${safeName}`,
                url: url
            });
            return true;
        } catch {
            // Ignore navigator.share failures and fall through to browser window.open
        }
    }

    // 3. DESKTOP BROWSER FALLBACK
    window.open(url, '_blank', 'noopener,noreferrer');
    return true;
}
