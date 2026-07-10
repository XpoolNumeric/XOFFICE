import { useState, useEffect } from 'react';
import { WifiOff } from 'lucide-react';
import './OfflineAlert.css';

export default function OfflineAlert() {
    const [isOffline, setIsOffline] = useState(!navigator.onLine);

    useEffect(() => {
        const handleOnline = () => setIsOffline(false);
        const handleOffline = () => setIsOffline(true);

        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);

        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
        };
    }, []);

    if (!isOffline) return null;

    return (
        <div className="offline-alert-overlay">
            <div className="offline-alert-card">
                <div className="offline-icon-wrapper">
                    <WifiOff className="offline-icon" />
                </div>
                <div className="offline-content">
                    <h3>No Internet Connection</h3>
                    <p>Please check your network settings.</p>
                </div>
            </div>
        </div>
    );
}
