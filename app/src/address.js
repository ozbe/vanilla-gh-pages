// Addresses as the app saves them (URL+Cleaning.swift), for Save Link.

const TRACKING = new Set(['fbclid', 'gclid', 'gbraid', 'wbraid', 'dclid', 'msclkid', 'twclid', 'ttclid',
    'li_fat_id', 'mc_cid', 'mc_eid', 'igshid', 'yclid', '_hsenc', '_hsmi', 'mkt_tok', 'vero_id']);

/// What was typed or pasted as a web address: https:// where it has no scheme. Null where it isn't one.
export function webAddress(typed) {
    const text = (typed ?? '').trim();
    if (!text || /\s/.test(text)) return null;
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
    try {
        const url = new URL(hasScheme ? text : `https://${text}`);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
        if (url.username || url.password) return null;
        return url.hostname.includes('.') ? url.href : null;
    } catch {
        return null;
    }
}

/// Without its fragment and tracking parameters, the rest as it's written (`cleanedForSaving`).
export function cleanedForSaving(address) {
    const url = new URL(address);
    url.hash = '';
    const query = url.search.slice(1);
    if (query) {
        url.search = query.split('&').filter((item) => {
            let name = item.split('=')[0];
            try { name = decodeURIComponent(name); } catch {}
            name = name.toLowerCase();
            return !name.startsWith('utm_') && !TRACKING.has(name);
        }).join('&');
    }
    return url.href;
}

/// What two saved addresses of one page share (`equivalentAddressKey`), or null for one that isn't
/// a web page's.
export function addressKey(address) {
    let url;
    try { url = new URL(cleanedForSaving(address)); } catch { return null; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const host = url.hostname.replace(/^(www|m|mobile|amp)\./, '');
    const path = url.pathname.split('/').filter((s) => s && s !== 'amp' && s !== 'm').join('/');
    const query = url.search.slice(1).split('&').filter(Boolean).map((i) => (i.includes('=') ? i : `${i}=`)).sort().join('&');
    return `${host}:${url.port}/${path}?${query}`;
}
