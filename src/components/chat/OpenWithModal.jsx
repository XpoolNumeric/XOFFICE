import React, { useState, useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { downloadFile } from '../../utils/fileDownloadManager';
import { openFileWithAppChooser, resolveMimeType } from '../../utils/appOpener';
import './OpenWithModal.css';

/**
 * Android "Open with" Bottom Sheet Dialog matching Image 2
 * Displays:
 *  - Drive PDF Viewer
 *  - ChatGPT
 *  - Convert PDF to JPG
 *  - Save to OKEN Scanner
 *  - Mi PDF Viewer
 *  - More Apps (Native System Intent)
 * Action buttons: "Once" and "Always"
 */
function isSafeExternalUrl(url) {
    return /^https?:\/\//i.test(String(url || '').trim());
}

export default function OpenWithModal({
    isOpen,
    fileUrl,
    fileName = 'Document.pdf',
    mimeType = 'application/pdf',
    onClose
}) {
    const isNative = Capacitor.isNativePlatform();

    useEffect(() => {
        if (isOpen && fileUrl && isNative) {
            onClose();
            openFileWithAppChooser({ url: fileUrl, fileName, mimeType: resolveMimeType(fileName, mimeType) });
        }
    }, [isOpen, fileUrl, fileName, mimeType, isNative, onClose]);

    if (!isOpen || !fileUrl || isNative) return null;

    return (
        <OpenWithModalDialog
            fileUrl={fileUrl}
            fileName={fileName}
            mimeType={mimeType}
            onClose={onClose}
        />
    );
}

function OpenWithModalDialog({
    fileUrl,
    fileName,
    mimeType,
    onClose
}) {
    const [selectedApp, setSelectedApp] = useState(
        () => localStorage.getItem('xoffice_pref_pdf_opener') || 'drive'
    );

    const handleExecuteApp = async (appId, isAlways = false) => {
        if (isAlways) {
            localStorage.setItem('xoffice_pref_pdf_opener', appId);
        }

        onClose();

        switch (appId) {
            case 'drive': {
                // Open via Google Drive / Google Docs Online PDF Viewer (only for http/https URLs)
                if (!isSafeExternalUrl(fileUrl)) break;
                const driveViewerUrl = `https://docs.google.com/viewer?url=${encodeURIComponent(fileUrl)}&embedded=false`;
                window.open(driveViewerUrl, '_blank', 'noopener,noreferrer');
                break;
            }
            case 'chatgpt': {
                // Copy link or prompt and open ChatGPT
                try {
                    await navigator.clipboard?.writeText(`Please summarize or explain this document: ${fileUrl}`);
                } catch {
                    // Ignore clipboard permission failure
                }
                window.open('https://chatgpt.com/', '_blank', 'noopener,noreferrer');
                break;
            }
            case 'convert': {
                // Open PDF to JPG tool
                window.open('https://www.ilovepdf.com/pdf_to_jpg', '_blank', 'noopener,noreferrer');
                break;
            }
            case 'oken': {
                // Download file locally as OKEN save
                await downloadFile(fileUrl, fileName);
                break;
            }
            case 'mipdf': {
                // Direct PDF viewer / browser window (http/https only)
                if (!isSafeExternalUrl(fileUrl)) break;
                window.open(fileUrl, '_blank', 'noopener,noreferrer');
                break;
            }
            case 'more':
            default: {
                // Native OS App Chooser / Share Intent
                await openFileWithAppChooser({ url: fileUrl, fileName, mimeType });
                break;
            }
        }
    };

    const handleAppClick = (appId) => {
        if (selectedApp === appId) {
            // Second click triggers execution (like standard Android tap-to-open)
            handleExecuteApp(appId, false);
        } else {
            setSelectedApp(appId);
        }
    };

    return (
        <div className="open-with-overlay" onClick={onClose}>
            <div className="open-with-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="open-with-handle-bar" />
                <h3 className="open-with-title">Open with</h3>
                <div className="open-with-filename-preview" title={fileName}>
                    {fileName}
                </div>

                <div className="open-with-apps-grid">
                    {/* 1. Drive PDF Viewer */}
                    <div 
                        className={`open-with-app-item ${selectedApp === 'drive' ? 'selected' : ''}`}
                        onClick={() => handleAppClick('drive')}
                    >
                        <div className="open-with-icon-wrapper" style={{ backgroundColor: '#ffffff' }}>
                            <svg viewBox="0 0 87.3 78" width="30" height="30">
                                <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8H0c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/>
                                <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44c-.8 1.4-1.2 2.95-1.2 4.5h27.5z" fill="#00ac47"/>
                                <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.5l5.85 10.15z" fill="#ea4335"/>
                                <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/>
                                <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/>
                                <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/>
                            </svg>
                        </div>
                        <span className="open-with-app-name">Drive PDF Viewer</span>
                    </div>

                    {/* 2. ChatGPT */}
                    <div 
                        className={`open-with-app-item ${selectedApp === 'chatgpt' ? 'selected' : ''}`}
                        onClick={() => handleAppClick('chatgpt')}
                    >
                        <div className="open-with-icon-wrapper" style={{ backgroundColor: '#ffffff' }}>
                            <svg viewBox="0 0 24 24" width="28" height="28" fill="#10a37f">
                                <path d="M22.28 9.87a5.98 5.98 0 0 0-.52-4.88 6.08 6.08 0 0 0-6.49-2.83 6.07 6.07 0 0 0-4.71-2.16c-3.13 0-5.73 2.37-6 5.48a6.07 6.07 0 0 0-4.04 2.93 6.04 6.04 0 0 0 .72 7.02 5.98 5.98 0 0 0 .52 4.88 6.08 6.08 0 0 0 6.49 2.83 6.05 6.05 0 0 0 4.71 2.16c3.13 0 5.73-2.37 6-5.48a6.07 6.07 0 0 0 4.04-2.93 6.05 6.05 0 0 0-.72-7.02zM13 20.88a4.48 4.48 0 0 1-2.91-1.07l.15-.08 4.83-2.79a.8.8 0 0 0 .4-.69v-6.82l2.05 1.18c.03.02.04.05.04.09v5.71a4.49 4.49 0 0 1-4.56 4.47zM4.34 16.9a4.49 4.49 0 0 1-.57-3.05l.14.09 4.84 2.79a.8.8 0 0 0 .8 0l5.91-3.41v2.37c0 .04-.02.07-.05.09l-4.95 2.86a4.49 4.49 0 0 1-6.12-1.64zm-1.6-8.2a4.47 4.47 0 0 1 2.34-1.98v5.74a.8.8 0 0 0 .4.69l5.9 3.41-2.05 1.18a.1.1 0 0 1-.1 0L4.28 14.88a4.49 4.49 0 0 1-1.54-6.18zm14.12 2.6-5.91-3.41 2.05-1.18c.03-.02.07-.02.1 0l4.95 2.86a4.49 4.49 0 0 1 .8 7.37v-5.74a.8.8 0 0 0-.4-.7zm2.4-2.3-4.84-2.79a.8.8 0 0 0-.8 0l-5.9 3.41V7.25c0-.04.02-.07.05-.09l4.95-2.86a4.49 4.49 0 0 1 6.54 4.54v.16zm-8.26 4.77-2.37-1.37 2.37-1.37 2.37 1.37-2.37 1.37z"/>
                            </svg>
                        </div>
                        <span className="open-with-app-name">ChatGPT</span>
                    </div>

                    {/* 3. Convert PDF to JPG */}
                    <div 
                        className={`open-with-app-item ${selectedApp === 'convert' ? 'selected' : ''}`}
                        onClick={() => handleAppClick('convert')}
                    >
                        <div className="open-with-icon-wrapper" style={{ backgroundColor: '#0f766e' }}>
                            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <rect width="18" height="18" x="3" y="3" rx="2" ry="2"/>
                                <circle cx="8.5" cy="8.5" r="1.5"/>
                                <path d="m21 15-5-5L5 21"/>
                            </svg>
                        </div>
                        <span className="open-with-app-name">Convert PDF to JPG</span>
                    </div>

                    {/* 4. Save to OKEN Scanner */}
                    <div 
                        className={`open-with-app-item ${selectedApp === 'oken' ? 'selected' : ''}`}
                        onClick={() => handleAppClick('oken')}
                    >
                        <div className="open-with-icon-wrapper" style={{ backgroundColor: '#16a34a' }}>
                            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                <circle cx="12" cy="12" r="8"/>
                                <path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>
                            </svg>
                        </div>
                        <span className="open-with-app-name">Save to OKEN Scanner</span>
                    </div>

                    {/* 5. Mi PDF Viewer */}
                    <div 
                        className={`open-with-app-item ${selectedApp === 'mipdf' ? 'selected' : ''}`}
                        onClick={() => handleAppClick('mipdf')}
                    >
                        <div className="open-with-icon-wrapper" style={{ backgroundColor: '#2563eb' }}>
                            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                                <polyline points="14 2 14 8 20 8"/>
                                <line x1="16" y1="13" x2="8" y2="13"/>
                                <line x1="16" y1="17" x2="8" y2="17"/>
                                <polyline points="10 9 9 9 8 9"/>
                            </svg>
                        </div>
                        <span className="open-with-app-name">Mi PDF Viewer</span>
                    </div>

                    {/* 6. More Apps */}
                    <div 
                        className={`open-with-app-item ${selectedApp === 'more' ? 'selected' : ''}`}
                        onClick={() => handleAppClick('more')}
                    >
                        <div className="open-with-icon-wrapper" style={{ backgroundColor: '#334155' }}>
                            <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <circle cx="12" cy="12" r="1"/>
                                <circle cx="19" cy="12" r="1"/>
                                <circle cx="5" cy="12" r="1"/>
                            </svg>
                        </div>
                        <span className="open-with-app-name">More Apps</span>
                    </div>
                </div>

                <div className="open-with-actions-row">
                    <button 
                        type="button" 
                        className="open-with-btn btn-once"
                        onClick={() => handleExecuteApp(selectedApp, false)}
                    >
                        Once
                    </button>
                    <button 
                        type="button" 
                        className="open-with-btn btn-always"
                        onClick={() => handleExecuteApp(selectedApp, true)}
                    >
                        Always
                    </button>
                </div>
            </div>
        </div>
    );
}
