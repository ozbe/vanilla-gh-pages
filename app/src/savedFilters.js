// Saved filters (WEB_PLAN.md, step 6b): the app keeps them as `SavedFilter` records
// (`SavedFilterRecord`), their criteria the JSON `SavedFilter.Criteria` encodes to. The web shows
// the extracts' ones, favourites first, and applies them to the kept copy as `FilterScope` does.
// Discover's arrive too but aren't shown: its posts are kept on each device, not here.

import { normalizeTagName } from './records.js';
import { isLikelyPreview } from './filters.js';

/// `SavedFilter.Criteria` from its JSON: `{ place: 'extracts', scope }`, `{ place: 'discover' }`,
/// or null where it can't be read (written by a newer app, say), as `SavedFilter(record:)` leaves
/// such a one out. Swift encodes the enum's case as `{"extracts":{"_0":{…}}}`; `FilterScope` needs
/// its search and read status, and reads the rest as absent where they're missing.
export function parseCriteria(json) {
    let value;
    try { value = JSON.parse(json); } catch { return null; }
    if (!value || typeof value !== 'object') return null;
    const keys = Object.keys(value);
    if (keys.length !== 1) return null;
    const inner = value[keys[0]]?._0;
    if (!inner || typeof inner !== 'object') return null;
    if (keys[0] === 'discover') return { place: 'discover' };
    if (keys[0] !== 'extracts') return null;
    if (typeof inner.searchText !== 'string' || typeof inner.isRead !== 'boolean' || typeof inner.isUnread !== 'boolean') return null;
    const strings = (list) => (Array.isArray(list) ? list.filter((s) => typeof s === 'string') : []);
    return {
        place: 'extracts',
        scope: {
            searchText: inner.searchText,
            isRead: inner.isRead,
            isUnread: inner.isUnread,
            tagNames: strings(inner.tagNames),
            noTags: inner.noTags === true,
            onlyPreviews: inner.onlyPreviews === true,
            onlyHighlighted: inner.onlyHighlighted === true,
            // Any kind, even one this page doesn't know: it narrows only in the app (`appOnly`).
            kind: typeof inner.kind === 'string' ? inner.kind : null,
            hosts: strings(inner.hosts),
        },
    };
}

/// Whether `a` is kept over `b`, two records of the same filter, as `SavedFilterRecord.isKept`: the
/// one changed last, then the one made first, then by values that sync, so every device and this
/// page keep the same one.
export function isKept(a, b) {
    const [x, y] = [a.modifiedAt ?? -Infinity, b.modifiedAt ?? -Infinity];
    if (x !== y) return x > y;
    const [p, q] = [a.createdAt ?? -Infinity, b.createdAt ?? -Infinity];
    if (p !== q) return p < q;
    const mine = [a.name, a.symbol, a.criteria].map((s) => s ?? '');
    const theirs = [b.name, b.symbol, b.criteria].map((s) => s ?? '');
    for (let i = 0; i < mine.length; i++) {
        if (mine[i] !== theirs[i]) return mine[i] < theirs[i];
    }
    return a.order < b.order;
}

/// The order every device shows, as `SavedFilterStore.precedes`: by `order`, ties by id.
function precedes(a, b) {
    return a.order !== b.order ? a.order - b.order : (a.filterID < b.filterID ? -1 : a.filterID > b.filterID ? 1 : 0);
}

/// The extracts' saved filters, as the sidebar lists them: favourites, then the rest, each in the
/// person's order. One record kept per filter; those that can't be read, and Discover's, left out.
/// `{ id, name, symbol, isEmoji, includesSearch, showsCount, isFavorite, scope, appOnly }`.
export function savedFilters(library) {
    const kept = new Map();
    for (const record of library.byKind.savedFilter.values()) {
        if (!record.filterID) continue;
        const other = kept.get(record.filterID);
        if (!other || isKept(record, other)) kept.set(record.filterID, record);
    }
    const filters = [];
    for (const record of [...kept.values()].sort(precedes)) {
        if (record.name == null || record.symbol == null || record.criteria == null) continue;
        const criteria = parseCriteria(record.criteria);
        if (criteria?.place !== 'extracts') continue;
        filters.push({
            id: record.filterID,
            name: record.name,
            symbol: record.symbol,
            isEmoji: isEmoji(record.symbol),
            includesSearch: record.includesSearch,
            showsCount: record.showsCount,
            isFavorite: record.isFavorite,
            scope: criteria.scope,
            appOnly: criteria.scope.kind != null,
        });
    }
    return [...filters.filter((f) => f.isFavorite), ...filters.filter((f) => !f.isFavorite)];
}

/// Whether a symbol is an emoji the person typed rather than an SF Symbol's name, which is always
/// plain ASCII (`SavedFilter.isEmoji`).
export function isEmoji(symbol) {
    return /[^\x00-\x7F]/.test(symbol);
}

/// Whether an extract's address is on `host`, as `FilterScope.predicate(forHost:)` matches it:
/// http or https, with or without www., m., mobile. or amp., any port, ignoring case.
export function isOnHost(url, host) {
    if (typeof url !== 'string') return false;
    const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^https?://((www|m|mobile|amp)\\.)?${escaped}(:[0-9]+)?([/?#][\\s\\S]*)?$`, 'i').test(url);
}

/// The extracts `filter`'s criteria leave, newest first as given, without its search: the page's
/// search applies it (`filterExtracts`). A tag it names that's gone leaves none, as in the app.
export function applyScope(library, scope, extracts = library.extracts()) {
    let tagIDs = [];
    if (scope.tagNames.length > 0) {
        const names = new Set(scope.tagNames.map(normalizeTagName));
        for (const name of names) {
            const tag = library.tagNamed(name);
            if (!tag) return [];
            tagIDs.push(tag.id);
        }
    }
    const readOnly = scope.isRead && !scope.isUnread;
    const unreadOnly = !scope.isRead && scope.isUnread;
    return extracts.filter((extract) => {
        if (readOnly && !extract.isRead) return false;
        if (unreadOnly && extract.isRead) return false;
        if (scope.noTags) {
            if (library.tagsOf(extract.id).length > 0) return false;
        } else if (tagIDs.length > 0) {
            const own = new Set(library.tagsOf(extract.id).map((t) => t.id));
            if (!tagIDs.every((id) => own.has(id))) return false;
        }
        if (scope.onlyPreviews && !isLikelyPreview(extract)) return false;
        if (scope.onlyHighlighted && library.highlightsOf(extract.id).length === 0) return false;
        if (scope.hosts.length > 0 && !scope.hosts.some((host) => isOnHost(extract.url, host))) return false;
        return true;
    });
}

/// The names of the kinds of thing a page can state about itself (`ExtractStructuredData.Kind`), for
/// the note on a filter that narrows by one.
const KIND_TITLES = {
    recipe: 'Recipes', event: 'Events', job: 'Jobs', place: 'Places', howTo: 'How-Tos',
    item: 'Products and Reviews', questions: 'Questions', media: 'Media',
    factCheck: 'Fact Checks',
};

/// The note under a filter's list where part of it narrows only in the app, or null.
export function appOnlyNote(filter) {
    if (!filter?.appOnly) return null;
    const kind = KIND_TITLES[filter.scope.kind] ?? 'a kind of page';
    return `Showing these without narrowing to ${kind}, which only the app can do.`;
}

/// SF Symbols the app offers for a saved filter (`SavedFilter.symbols`), as a character the
/// browser can draw. Any other, a symbol from a newer app, shows as the first.
const SYMBOLS = {
    'line.3.horizontal.decrease.circle': '≡', book: '📖', 'books.vertical': '📚', bookmark: '🔖',
    newspaper: '📰', magazine: '📔', 'doc.text': '📄', highlighter: '🖍', pencil: '✏️',
    'quote.opening': '❝', 'fork.knife': '🍴', 'cup.and.saucer': '☕', briefcase: '💼',
    'building.2': '🏢', 'chart.line.uptrend.xyaxis': '📈', 'dollarsign.circle': '💲', cart: '🛒',
    gift: '🎁', star: '⭐', heart: '❤️', flag: '🚩', bolt: '⚡', flame: '🔥', sparkles: '✨',
    globe: '🌐', map: '🗺', airplane: '✈️', car: '🚗', house: '🏠', leaf: '🍃', clock: '🕒',
    calendar: '📅', lightbulb: '💡', brain: '🧠', graduationcap: '🎓', atom: '⚛️', flask: '⚗️',
    hammer: '🔨', 'wrench.and.screwdriver': '🛠', laptopcomputer: '💻', gamecontroller: '🎮',
    'music.note': '🎵', film: '🎬', camera: '📷', paintbrush: '🖌', photo: '🖼', sportscourt: '🏟',
    'figure.run': '🏃', dumbbell: '🏋️', 'cross.case': '🩺', pawprint: '🐾', 'person.2': '👥',
    'bubble.left.and.bubble.right': '💬', tray: '📥', tag: '🏷', moon: '🌙', 'sun.max': '☀️',
    cloud: '☁️', 'mountain.2': '⛰', tortoise: '🐢',
};

/// What to draw for a filter's symbol: its emoji, or the nearest character to its SF Symbol.
export function symbolText(filter) {
    if (filter.isEmoji) return filter.symbol;
    return SYMBOLS[filter.symbol] ?? '≡';
}
