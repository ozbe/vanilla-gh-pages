// What the library's list shows: the filters (All, Unread, each tag, each site), the extracts a
// filter and a search leave, and each row's lines, as the app's list has them
// (`ExtractsView.ExtractRow`, `Extract.listSubtitle`).

import { newestFirst } from './library.js';
import { savedFilters, applyScope } from './savedFilters.js';

/// An adult's reading speed, in words a minute, as `Extract.wordsPerMinute`.
export const WORDS_PER_MINUTE = 230;

export function host(extract) {
    try {
        const url = new URL(extract.url);
        return url.protocol === 'file:' ? null : url.hostname;
    } catch {
        return null;
    }
}

/// A site's name for filtering: its host without "www.".
export function site(extract) {
    const h = host(extract);
    return h ? h.replace(/^www\./, '') : null;
}

/// Where the extract came from: the host, or for one that came as a file, the file's name.
export function sourceName(extract) {
    return host(extract) ?? extract.siteName ?? (extract.url?.startsWith('file:') ? 'File' : null);
}

/// Whole minutes rounded up, never less than one; null where the words weren't counted.
export function readingMinutes(extract) {
    return extract.wordCount > 0 ? Math.max(1, Math.ceil(extract.wordCount / WORDS_PER_MINUTE)) : null;
}

/// The row's title: the extract's, or its whole address where it has none.
export function rowTitle(extract) {
    return extract.title ?? extract.url ?? '';
}

/// The line under a row's title, "theatlantic.com · 8 min": the host only where the row has a
/// title, since without one the title is the address.
export function listSubtitle(extract) {
    const minutes = readingMinutes(extract);
    const parts = [extract.title ? sourceName(extract) : null, minutes ? `${minutes} min` : null].filter(Boolean);
    return parts.length > 0 ? parts.join(' · ') : null;
}

/// Whether what was saved is probably only a paywalled page's preview, as `isLikelyPreview`.
export function isLikelyPreview(extract) {
    return extract.isPaywalled && extract.wordCount < 400;
}

/// The sites in the library with how many extracts each, most first, then by name.
export function sites(extracts) {
    const counts = new Map();
    for (const extract of extracts) {
        const name = site(extract);
        if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts].map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/// Text folded for matching: lower case, without accents.
export function fold(text) {
    return (text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function haystack(extract) {
    return fold([extract.title, extract.siteName, host(extract), extract.byline, extract.excerpt, extract.url].filter(Boolean).join('\n'));
}

/// The extracts `filter` (`{ kind: 'all' | 'unread' | 'tag' | 'site' | 'saved', id }`) and `query` leave,
/// newest first. Every word of the query must appear, in any of title, site, byline, excerpt or
/// address. Haystacks are kept per extract object, so typing doesn't fold them all again.
export function filterExtracts(library, filter = { kind: 'all' }, query = '') {
    let extracts;
    switch (filter.kind) {
        case 'unread': extracts = library.extracts().filter((e) => !e.isRead); break;
        case 'tag': extracts = library.extractsTagged(filter.id); break;
        case 'site': extracts = library.extracts().filter((e) => site(e) === filter.id); break;
        // A saved filter's search, where it has one, is put in the search box as it's chosen, as
        // the app does, so `query` carries it.
        case 'saved': {
            const saved = savedFilters(library).find((f) => f.id === filter.id);
            extracts = saved ? applyScope(library, saved.scope) : [];
            break;
        }
        default: extracts = library.extracts();
    }
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (words.length === 0) return extracts;
    return extracts.filter((extract) => {
        let text = haystacks.get(extract);
        if (text == null) haystacks.set(extract, text = haystack(extract));
        return words.every((word) => text.includes(word));
    }).sort(newestFirst);
}

const haystacks = new WeakMap();

/// The filter's name, for the list's heading.
export function filterTitle(library, filter) {
    switch (filter.kind) {
        case 'unread': return 'Unread';
        case 'tag': return library.get(filter.id)?.name ?? 'Tag';
        case 'site': return filter.id;
        case 'saved': return savedFilters(library).find((f) => f.id === filter.id)?.name ?? 'Saved Filter';
        default: return 'All';
    }
}
