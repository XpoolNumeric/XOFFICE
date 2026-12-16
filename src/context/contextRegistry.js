import { createContext } from 'react';

const GLOBAL_CONTEXT_REGISTRY_KEY = '__XOFFICE_SHARED_REACT_CONTEXTS__';

/**
 * Reuse a single React Context instance per key across Vite HMR reloads
 * so Fast Refresh never disconnects Providers from consumers and throws
 * undefined context errors during live development.
 */
export function getSharedContext(name, defaultValue) {
    const root = typeof globalThis !== 'undefined' ? globalThis : window;
    if (!root[GLOBAL_CONTEXT_REGISTRY_KEY]) {
        root[GLOBAL_CONTEXT_REGISTRY_KEY] = {};
    }
    if (!root[GLOBAL_CONTEXT_REGISTRY_KEY][name]) {
        root[GLOBAL_CONTEXT_REGISTRY_KEY][name] = createContext(defaultValue);
    }
    return root[GLOBAL_CONTEXT_REGISTRY_KEY][name];
}
