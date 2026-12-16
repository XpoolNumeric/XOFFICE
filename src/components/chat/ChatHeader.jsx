import React from 'react';
import { 
    ChevronLeft, Hash, Shield, Users, Palette, Lock
} from 'lucide-react';

export default function ChatHeader({
    activeConversation,
    typingText,
    isOnline,
    onlineCount = 0,
    onBack,
    onToggleInfoPanel
}) {
    if (!activeConversation) return null;

    const isGroup = activeConversation.type === 'group';
    const isDirect = activeConversation.type === 'direct';
    const isCommon = activeConversation.id === 'common' || activeConversation.iconType === 'common';
    const isDev = activeConversation.id === 'developers' || activeConversation.iconType === 'developers';
    const isDes = activeConversation.id === 'designer' || activeConversation.iconType === 'designer';
    const isAdm = activeConversation.id === 'admin' || activeConversation.iconType === 'admin';

    return (
        <div className="wa-active-chat-header">
            {/* Left section: Mobile back button + Avatar + Titles */}
            <div className="wa-header-left">
                {/* Back button */}
                <button 
                    type="button" 
                    className="wa-header-back-btn" 
                    onClick={onBack}
                    aria-label="Back to conversations"
                    title="Back"
                >
                    <ChevronLeft size={22} />
                </button>

                {/* Avatar with click to open info panel */}
                <div 
                    className="wa-header-avatar-wrap"
                    onClick={onToggleInfoPanel}
                    title="View details"
                >
                    {isDirect ? (
                        activeConversation.avatarUrl ? (
                            <img src={activeConversation.avatarUrl} alt={activeConversation.title} className="wa-header-avatar-img" />
                        ) : (
                            <div className="wa-header-avatar-placeholder direct">
                                {activeConversation.title?.charAt(0) || 'U'}
                            </div>
                        )
                    ) : isDev ? (
                        <div className="wa-header-avatar-placeholder developers">
                            <Users size={20} />
                        </div>
                    ) : isDes ? (
                        <div className="wa-header-avatar-placeholder designer">
                            <Palette size={20} />
                        </div>
                    ) : isCommon ? (
                        <div className="wa-header-avatar-placeholder common">
                            <Hash size={20} />
                        </div>
                    ) : isAdm ? (
                        <div className="wa-header-avatar-placeholder admin">
                            <Shield size={20} />
                        </div>
                    ) : (activeConversation.avatarUrl || (typeof activeConversation.icon === 'string' && (activeConversation.icon.startsWith('http') || activeConversation.icon.startsWith('data:')))) ? (
                        <img src={activeConversation.avatarUrl || activeConversation.icon} alt={activeConversation.title} className="wa-header-avatar-img" />
                    ) : (
                        <div className="wa-header-avatar-placeholder group">
                            <span>{activeConversation.icon || <Users size={20} />}</span>
                        </div>
                    )}

                    {/* Online Dot for Common room or direct partner */}
                    {(isCommon || (isDirect && isOnline)) && (
                        <span className="wa-header-online-dot" title="Online" />
                    )}
                </div>

                {/* Info Text */}
                <div 
                    className="wa-header-meta"
                    onClick={onToggleInfoPanel}
                    title="View details"
                >
                    <div className="wa-header-title-row">
                        <h2 className="wa-header-title">{activeConversation.title}</h2>
                        {isCommon && <span className="wa-open-badge">OPEN</span>}
                        {isAdm && <Lock size={14} className="text-rose-400 flex-shrink-0" />}
                    </div>
                    <div className="wa-header-subtitle">
                        {typingText ? (
                            <span className="wa-typing-status-pulse">
                                {typingText}
                            </span>
                        ) : isDirect ? (
                            isOnline ? (
                                <span className="text-emerald-500 font-medium">Online</span>
                            ) : (
                                <span>Offline • Click for info</span>
                            )
                        ) : isGroup ? (
                            <span>
                                {onlineCount > 0 ? `${onlineCount} online • ` : ''}
                                {activeConversation.membersCount || 0} members • Tap for info
                            </span>
                        ) : isCommon ? (
                            <span>Company-wide team room</span>
                        ) : (
                            <span>{activeConversation.subtitle || 'Tap for info'}</span>
                        )}
                    </div>
                </div>
            </div>

            {/* Right section: Actions */}
            <div className="wa-header-actions" />
        </div>
    );
}
