import React from 'react';

/**
 * WhatsApp-style responsive media grid for chat bubbles
 * Handles 1, 2, 3, and 4+ photos with overflow "+N" overlay.
 */
export default function WhatsAppMediaGrid({
    attachments = [],
    files = [],
    fallbackUrl,
    onPhotoClick,
    onImageClick
}) {
    const clickHandler = onPhotoClick || onImageClick;
    const rawList = (files && files.length > 0) ? files : (attachments && attachments.length > 0 ? attachments : []);
    
    // Normalize into array of objects with url
    const items = rawList.map(item => {
        if (typeof item === 'string') return { url: item };
        return { url: item.url || item.file_url || '', name: item.fileName || item.file_name || 'Photo' };
    }).filter(i => !!i.url);

    if (items.length === 0 && fallbackUrl) {
        items.push({ url: fallbackUrl, name: 'Photo' });
    }

    if (items.length === 0) return null;

    const count = items.length;

    const triggerClick = (idx, url) => {
        if (onPhotoClick) {
            onPhotoClick(url, idx, items.map(i => i.url));
        } else if (onImageClick) {
            onImageClick(idx, url, items.map(i => i.url));
        }
    };

    // 1 Image
    if (count === 1) {
        const item = items[0];
        return (
            <div className="wa-media-grid-wrap count-1">
                <div 
                    className="wa-grid-cell"
                    onClick={() => triggerClick(0, item.url)}
                >
                    <img src={item.url} alt="Photo" loading="lazy" />
                </div>
            </div>
        );
    }

    // 2 Images
    if (count === 2) {
        return (
            <div className="wa-media-grid-wrap count-2">
                {items.map((item, idx) => (
                    <div 
                        key={idx}
                        className="wa-grid-cell"
                        onClick={() => triggerClick(idx, item.url)}
                    >
                        <img src={item.url} alt={`Photo ${idx + 1}`} loading="lazy" />
                    </div>
                ))}
            </div>
        );
    }

    // 3 Images
    if (count === 3) {
        return (
            <div className="wa-media-grid-wrap count-3">
                <div 
                    className="wa-grid-cell cell-primary"
                    onClick={() => triggerClick(0, items[0].url)}
                >
                    <img src={items[0].url} alt="Photo 1" loading="lazy" />
                </div>
                <div className="wa-grid-col-split">
                    {items.slice(1, 3).map((item, idx) => (
                        <div 
                            key={idx + 1}
                            className="wa-grid-cell"
                            onClick={() => triggerClick(idx + 1, item.url)}
                        >
                            <img src={item.url} alt={`Photo ${idx + 2}`} loading="lazy" />
                        </div>
                    ))}
                </div>
            </div>
        );
    }

    // 4 or more Images
    const displayItems = items.slice(0, 4);
    const extraCount = count - 4;

    return (
        <div className="wa-media-grid-wrap count-4">
            {displayItems.map((item, idx) => {
                const isLast = idx === 3 && extraCount > 0;
                return (
                    <div 
                        key={idx}
                        className="wa-grid-cell"
                        onClick={() => triggerClick(idx, item.url)}
                    >
                        <img src={item.url} alt={`Photo ${idx + 1}`} loading="lazy" />
                        {isLast && (
                            <div className="wa-grid-overlay-more">
                                <span>+{extraCount + 1}</span>
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
