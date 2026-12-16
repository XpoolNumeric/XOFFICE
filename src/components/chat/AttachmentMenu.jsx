import React, { useEffect, useRef } from 'react';
import { Image, FileText, Video, Camera } from 'lucide-react';

/**
 * WhatsApp-style glassmorphism attachment popover menu
 */
export default function AttachmentMenu({
    isOpen,
    onClose,
    onSelectPhotos,
    onSelectDocument,
    onSelectVideo,
    onSelectCamera
}) {
    const menuRef = useRef(null);

    useEffect(() => {
        if (!isOpen) return;

        function handleClickOutside(event) {
            if (menuRef.current && !menuRef.current.contains(event.target)) {
                onClose();
            }
        }

        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('touchstart', handleClickOutside);

        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('touchstart', handleClickOutside);
        };
    }, [isOpen, onClose]);

    if (!isOpen) return null;

    return (
        <div ref={menuRef} className="wa-attachment-glass-menu" role="menu">
            <button
                type="button"
                className="wa-attach-menu-item photos"
                onClick={() => {
                    onClose();
                    onSelectPhotos();
                }}
            >
                <div className="wa-attach-circle icon-photos">
                    <Image size={20} />
                </div>
                <span>Photos</span>
            </button>

            <button
                type="button"
                className="wa-attach-menu-item document"
                onClick={() => {
                    onClose();
                    onSelectDocument();
                }}
            >
                <div className="wa-attach-circle icon-document">
                    <FileText size={20} />
                </div>
                <span>Document</span>
            </button>

            <button
                type="button"
                className="wa-attach-menu-item video"
                onClick={() => {
                    onClose();
                    onSelectVideo();
                }}
            >
                <div className="wa-attach-circle icon-video">
                    <Video size={20} />
                </div>
                <span>Video</span>
            </button>

            <button
                type="button"
                className="wa-attach-menu-item camera"
                onClick={() => {
                    onClose();
                    onSelectCamera();
                }}
            >
                <div className="wa-attach-circle icon-camera">
                    <Camera size={20} />
                </div>
                <span>Camera</span>
            </button>
        </div>
    );
}
