import { 
    Coffee, 
    Car, 
    Paperclip, 
    Zap, 
    Wrench, 
    Laptop, 
    Package,
    QrCode,
    Banknote,
    CreditCard,
    Building2
} from 'lucide-react';
import { supabase } from '../lib/supabase';

export const EXPENSE_CATEGORIES = [
    {
        id: 'food',
        label: 'Food & Pantry',
        sublabel: 'Tea, snacks, lunch, client meetings',
        icon: Coffee,
        color: '#f59e0b', // amber
        bgLight: 'rgba(245, 158, 11, 0.12)',
        borderColor: 'rgba(245, 158, 11, 0.25)'
    },
    {
        id: 'travel',
        label: 'Travel & Fuel',
        sublabel: 'Cab, auto, petrol, client visits',
        icon: Car,
        color: '#3b82f6', // blue
        bgLight: 'rgba(59, 130, 246, 0.12)',
        borderColor: 'rgba(59, 130, 246, 0.25)'
    },
    {
        id: 'supplies',
        label: 'Supplies & Stationery',
        sublabel: 'A4 sheets, pens, staplers, print toner',
        icon: Paperclip,
        color: '#8b5cf6', // purple
        bgLight: 'rgba(139, 92, 246, 0.12)',
        borderColor: 'rgba(139, 92, 246, 0.25)'
    },
    {
        id: 'utilities',
        label: 'Utilities & Bills',
        sublabel: 'EB bill, Wi-Fi, water dispenser',
        icon: Zap,
        color: '#eab308', // yellow
        bgLight: 'rgba(234, 179, 8, 0.12)',
        borderColor: 'rgba(234, 179, 8, 0.25)'
    },
    {
        id: 'maintenance',
        label: 'Repairs & Maintenance',
        sublabel: 'AC service, plumbing, electricals',
        icon: Wrench,
        color: '#f97316', // orange
        bgLight: 'rgba(249, 115, 22, 0.12)',
        borderColor: 'rgba(249, 115, 22, 0.25)'
    },
    {
        id: 'software',
        label: 'Software & IT',
        sublabel: 'Tools, cloud services, domains',
        icon: Laptop,
        color: '#06b6d4', // cyan
        bgLight: 'rgba(6, 182, 212, 0.12)',
        borderColor: 'rgba(6, 182, 212, 0.25)'
    },
    {
        id: 'other',
        label: 'Miscellaneous',
        sublabel: 'Courier, petty cash & other expenses',
        icon: Package,
        color: '#64748b', // slate
        bgLight: 'rgba(100, 116, 139, 0.12)',
        borderColor: 'rgba(100, 116, 139, 0.25)'
    }
];

export const PAYMENT_METHODS = [
    { id: 'upi', label: 'UPI (GPay / PhonePe / Paytm)', icon: QrCode },
    { id: 'cash', label: 'Cash / Petty Cash', icon: Banknote },
    { id: 'card', label: 'Card (Credit / Debit)', icon: CreditCard },
    { id: 'bank_transfer', label: 'Net Banking / IMPS / NEFT', icon: Building2 }
];

export const getCategoryMeta = (categoryId) => {
    return EXPENSE_CATEGORIES.find(c => c.id === categoryId) || {
        id: categoryId || 'other',
        label: categoryId || 'Miscellaneous',
        icon: Package,
        color: '#64748b',
        bgLight: 'rgba(100, 116, 139, 0.12)',
        borderColor: 'rgba(100, 116, 139, 0.25)'
    };
};

/**
 * Compresses an image file in browser to ensure swift uploads and compact storage
 */
export const compressImage = (file, maxWidth = 1200, maxHeight = 1200, quality = 0.75) => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = (event) => {
            const img = new Image();
            img.src = event.target.result;
            img.onload = () => {
                let width = img.width;
                let height = img.height;

                if (width > height) {
                    if (width > maxWidth) {
                        height = Math.round((height * maxWidth) / width);
                        width = maxWidth;
                    }
                } else {
                    if (height > maxHeight) {
                        width = Math.round((width * maxHeight) / height);
                        height = maxHeight;
                    }
                }

                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);

                const dataUrl = canvas.toDataURL('image/jpeg', quality);
                resolve(dataUrl);
            };
            img.onerror = (err) => reject(err);
        };
        reader.onerror = (err) => reject(err);
    });
};

/**
 * Upload receipt image: Tries Supabase storage bucket first, falls back to base64 DataURL
 */
export const uploadReceipt = async (file, employeeId = 'general') => {
    if (!file) return null;

    try {
        const compressedDataUrl = await compressImage(file);

        // Convert data URL to Blob for Supabase storage attempt
        const res = await fetch(compressedDataUrl);
        const blob = await res.blob();
        const fileExt = 'jpg';
        const fileName = `${employeeId}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.${fileExt}`;
        const filePath = `receipts/${fileName}`;

        const { error: uploadError } = await supabase.storage
            .from('receipts')
            .upload(filePath, blob, {
                contentType: 'image/jpeg',
                upsert: true
            });

        if (!uploadError) {
            const { data } = supabase.storage.from('receipts').getPublicUrl(filePath);
            if (data?.publicUrl) {
                return data.publicUrl;
            }
        }
        
        // If storage bucket isn't set up yet or errors out, fallback to compressed Data URL
        return compressedDataUrl;
    } catch (err) {
        console.warn('Supabase storage upload failed, using inline image:', err);
        return await compressImage(file);
    }
};
