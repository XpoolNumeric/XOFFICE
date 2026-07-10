/**
 * Custom Toast Alert Override for window.alert
 * Replaces ugly browser alerts with a centered Apple-style frosted glass square,
 * complete with tick, cross, or info-mark animations.
 */

if (typeof window !== 'undefined') {
    window.alert = function(message) {
        // 1. Remove existing container if active
        const existing = document.getElementById('custom-toast-container');
        if (existing) {
            existing.remove();
        }

        // 2. Identify Toast Type & Clean message text
        let type = 'info';
        let cleanMessage = String(message || '');
        
        if (cleanMessage.includes('✅') || cleanMessage.toLowerCase().includes('success') || cleanMessage.toLowerCase().includes('successfully')) {
            type = 'success';
            cleanMessage = cleanMessage.replace('✅', '').trim();
        } else if (cleanMessage.includes('❌') || cleanMessage.toLowerCase().includes('failed') || cleanMessage.toLowerCase().includes('error') || cleanMessage.toLowerCase().includes('invalid') || cleanMessage.toLowerCase().includes('denied')) {
            type = 'error';
            cleanMessage = cleanMessage.replace('❌', '').trim();
        }

        // 3. Create structural elements
        const backdrop = document.createElement('div');
        backdrop.id = 'custom-toast-container';
        backdrop.className = 'custom-toast-backdrop';

        const card = document.createElement('div');
        card.className = `custom-toast-card ${type}`;

        const iconContainer = document.createElement('div');
        iconContainer.className = 'custom-toast-icon-container';

        // 4. Inject animated SVGs based on type
        if (type === 'success') {
            iconContainer.innerHTML = `
                <svg class="custom-toast-svg" viewBox="0 0 52 52">
                    <circle class="custom-toast-circle success" cx="26" cy="26" r="25" fill="none"/>
                    <path class="custom-toast-check" fill="none" d="M14.1 27.2l7.1 7.2 16.7-16.8"/>
                </svg>
            `;
        } else if (type === 'error') {
            iconContainer.innerHTML = `
                <svg class="custom-toast-svg" viewBox="0 0 52 52">
                    <circle class="custom-toast-circle error" cx="26" cy="26" r="25" fill="none"/>
                    <path class="custom-toast-cross" fill="none" d="M16 16l20 20M36 16L16 36"/>
                </svg>
            `;
        } else {
            iconContainer.innerHTML = `
                <svg class="custom-toast-svg" viewBox="0 0 52 52">
                    <circle class="custom-toast-circle info" cx="26" cy="26" r="25" fill="none"/>
                    <path class="custom-toast-info-mark" fill="none" d="M26 15v16M26 37h.01"/>
                </svg>
            `;
        }

        const text = document.createElement('p');
        text.className = 'custom-toast-message';
        text.innerText = cleanMessage;

        // 5. Append together
        card.appendChild(iconContainer);
        card.appendChild(text);
        backdrop.appendChild(card);
        document.body.appendChild(backdrop);

        // 6. Close helper function
        const dismissToast = () => {
            backdrop.classList.add('fade-out');
            card.classList.add('fade-out');
            setTimeout(() => {
                backdrop.remove();
            }, 300);
        };

        // 7. Auto-dismiss after 2.8s
        const autoDismissTimer = setTimeout(dismissToast, 2800);

        // 8. Allow click-to-dismiss immediately
        backdrop.addEventListener('click', () => {
            clearTimeout(autoDismissTimer);
            dismissToast();
        });
    };
}
