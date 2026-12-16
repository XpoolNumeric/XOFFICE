import { useState, useEffect, useCallback } from 'react';
import { Capacitor } from '@capacitor/core';
import { openFileWithAppChooser, resolveMimeType } from './appOpener';

const STORAGE_KEY = 'xoffice_downloaded_files';

/**
 * Safe local storage reader for downloaded files map
 */
export function getDownloadedFiles() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch (e) {
        console.warn('Failed to read downloaded files from localStorage:', e);
        return {};
    }
}

/**
 * Check if a specific file URL has been downloaded previously
 */
export function isDocDownloaded(fileUrl) {
    if (!fileUrl) return false;
    const files = getDownloadedFiles();
    return Boolean(files[fileUrl]);
}

/**
 * Mark a file as downloaded in localStorage and notify active listeners
 */
export function markDocDownloaded(fileUrl, meta = {}) {
    if (!fileUrl) return;
    try {
        const files = getDownloadedFiles();
        files[fileUrl] = {
            downloadedAt: Date.now(),
            fileName: meta.fileName || 'file',
            ...meta
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(files));
        window.dispatchEvent(new CustomEvent('xoffice-doc-downloaded', {
            detail: { fileUrl, meta }
        }));
    } catch (e) {
        console.warn('Failed to save downloaded file status:', e);
    }
}

/**
 * Downloads a file to the user's computer via blob or link, and caches it
 */
export async function downloadFile(fileUrl, fileName) {
    if (!fileUrl) return false;
    const safeName = fileName || 'document';

    // On native mobile (Capacitor), do NOT use web <a download> links as that launches Chrome!
    // NativeFileOpener automatically downloads and caches natively.
    if (Capacitor.isNativePlatform()) {
        const resolvedMime = resolveMimeType(safeName);
        return await openFileWithAppChooser({ url: fileUrl, fileName: safeName, mimeType: resolvedMime });
    }

    try {
        // Attempt blob download (cleanest browser download without new tab)
        const response = await fetch(fileUrl, { mode: 'cors' });
        if (!response.ok) throw new Error(`HTTP error: ${response.status}`);
        const blob = await response.blob();

        // Optional CacheStorage persistence
        if ('caches' in window) {
            try {
                const cache = await caches.open('xoffice-chat-files-v1');
                const cacheResp = new Response(blob, {
                    headers: { 'Content-Type': blob.type || 'application/octet-stream' }
                });
                await cache.put(fileUrl, cacheResp);
            } catch (cacheErr) {
                // Ignore CacheStorage errors if quota exceeded or restricted
            }
        }

        const blobUrl = window.URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = safeName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        setTimeout(() => {
            window.URL.revokeObjectURL(blobUrl);
        }, 1500);

        return true;
    } catch (err) {
        console.warn('Direct blob download failed, falling back to direct anchor download:', err);
        const link = document.createElement('a');
        link.href = fileUrl;
        link.download = safeName;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        return true;
    }
}

/**
 * Open file directly or prompt user with app chooser
 */
export async function openFile(fileUrl, fileName, mimeType) {
    if (!fileUrl) return;
    const resolvedMime = resolveMimeType(fileName, mimeType);

    // On Native Android / iOS, trigger Native "Open with" Chooser directly!
    // Shows ONLY installed apps on user's phone (Drive, PowerPoint, WPS, etc.)
    // Never opens Chrome or prompts web download!
    if (Capacitor.isNativePlatform()) {
        return await openFileWithAppChooser({ url: fileUrl, fileName: fileName || 'Document', mimeType: resolvedMime });
    }

    // On web browser fallback, dispatch modal event
    window.dispatchEvent(new CustomEvent('xoffice-open-with', {
        detail: { fileUrl, fileName: fileName || 'Document.pdf', mimeType: resolvedMime }
    }));
}

/**
 * React hook to manage download status, button states, and open actions
 */
export function useDocDownload(fileUrl, fileName, isMe = false) {
    const [isDownloaded, setIsDownloaded] = useState(() => isMe || isDocDownloaded(fileUrl));
    const [isDownloading, setIsDownloading] = useState(false);

    useEffect(() => {
        if (isMe) {
            setIsDownloaded(true);
            return;
        }

        setIsDownloaded(isDocDownloaded(fileUrl));

        const handleUpdate = (e) => {
            if (e.detail?.fileUrl === fileUrl) {
                setIsDownloaded(true);
                setIsDownloading(false);
            }
        };

        window.addEventListener('xoffice-doc-downloaded', handleUpdate);
        return () => window.removeEventListener('xoffice-doc-downloaded', handleUpdate);
    }, [fileUrl, isMe]);

    const handleDownload = useCallback(async (e) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        if (!fileUrl || isDownloading) return;
        setIsDownloading(true);
        try {
            await downloadFile(fileUrl, fileName);
            markDocDownloaded(fileUrl, { fileName, downloadedAt: Date.now() });
            setIsDownloaded(true);
        } catch (err) {
            console.error('File download error:', err);
        } finally {
            setIsDownloading(false);
        }
    }, [fileUrl, fileName, isDownloading]);

    const handleOpen = useCallback(async (e) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        if (!fileUrl) return;
        await openFile(fileUrl, fileName);
    }, [fileUrl, fileName]);

    return {
        isDownloaded: isMe || isDownloaded,
        isDownloading,
        handleDownload,
        handleOpen
    };
}
