import { normalizeTagName } from './records.js';

// The kept copy of the library in memory: extracts, highlights, tags, their pairs, files and saved filters,
// keyed by record name, with what the list and reader ask of them. Records go in decoded
// (`records.js`); deletions come by name alone, so the copy finds what kind each was.

const KINDS = ['extract', 'highlight', 'tag', 'tagPair', 'file', 'savedFilter'];

export class Library {
    constructor() {
        this.byKind = Object.fromEntries(KINDS.map((kind) => [kind, new Map()]));
        this.kindOf = new Map();
        // Pairs and highlights by extract, rebuilt when they change.
        this.index = null;
    }

    /// Records restored from IndexedDB or decoded from CloudKit, and deletions. Returns whether
    /// anything changed.
    apply(items) {
        let changed = false;
        for (const item of items) {
            if (!item) continue;
            if (item.kind === 'deleted') {
                changed = this.remove(item.id) || changed;
                continue;
            }
            const map = this.byKind[item.kind];
            if (!map) continue;
            const old = this.kindOf.get(item.id);
            if (old && old !== item.kind) this.byKind[old].delete(item.id);
            map.set(item.id, item);
            this.kindOf.set(item.id, item.kind);
            changed = true;
        }
        if (changed) this.index = null;
        return changed;
    }

    remove(id) {
        const kind = this.kindOf.get(id);
        if (!kind) return false;
        this.byKind[kind].delete(id);
        this.kindOf.delete(id);
        this.index = null;
        return true;
    }

    has(id) {
        return this.kindOf.has(id);
    }

    get(id) {
        const kind = this.kindOf.get(id);
        return kind ? this.byKind[kind].get(id) : null;
    }

    /// Every record kept, for writing to IndexedDB.
    all() {
        return KINDS.flatMap((kind) => [...this.byKind[kind].values()]);
    }

    ids() {
        return [...this.kindOf.keys()];
    }

    count(kind) {
        return this.byKind[kind].size;
    }

    built() {
        if (this.index) return this.index;
        const tags = new Map();
        const highlights = new Map();
        const tagged = new Map();
        for (const pair of this.byKind.tagPair.values()) {
            // A pair whose extract or tag is gone (deleted, or not arrived yet) counts for nothing.
            if (!this.byKind.extract.has(pair.extract) || !this.byKind.tag.has(pair.tagID)) continue;
            push(tags, pair.extract, pair.tagID);
            push(tagged, pair.tagID, pair.extract);
        }
        for (const highlight of this.byKind.highlight.values()) {
            if (highlight.extract) push(highlights, highlight.extract, highlight);
        }
        for (const list of highlights.values()) list.sort(byPosition);
        this.index = { tags, highlights, tagged };
        return this.index;
    }

    /// Extracts newest first, by when they were saved.
    extracts() {
        return [...this.byKind.extract.values()].sort(newestFirst);
    }

    /// An extract's tags, by name.
    tagsOf(extractID) {
        return (this.built().tags.get(extractID) ?? [])
            .map((id) => this.byKind.tag.get(id))
            .sort((a, b) => a.name.localeCompare(b.name));
    }

    /// Tags with the number of extracts each is on, by name; a tag on none is left out, as the app's
    /// filters do.
    tags() {
        const tagged = this.built().tagged;
        return [...this.byKind.tag.values()]
            .map((tag) => ({ ...tag, count: (tagged.get(tag.id) ?? []).length }))
            .filter((tag) => tag.count > 0)
            .sort((a, b) => a.name.localeCompare(b.name));
    }

    /// The tag with this name, ignoring case and accents, or null.
    tagNamed(normalizedName) {
        for (const tag of this.byKind.tag.values()) {
            // Folded again: a name folded another way (or not at all) still matches.
            if (normalizeTagName(tag.normalizedName ?? tag.name) === normalizedName) return tag;
        }
        return null;
    }

    /// The records pairing an extract with a tag (one, unless two devices paired them at once).
    pairsOf(extractID, tagID) {
        return [...this.byKind.tagPair.values()].filter((pair) => pair.extract === extractID && pair.tagID === tagID);
    }

    /// Every tag, by name, including those on nothing: for suggesting names.
    allTags() {
        return [...this.byKind.tag.values()].sort((a, b) => a.name.localeCompare(b.name));
    }

    extractsTagged(tagID) {
        return (this.built().tagged.get(tagID) ?? []).map((id) => this.byKind.extract.get(id)).sort(newestFirst);
    }

    highlightsOf(extractID) {
        return this.built().highlights.get(extractID) ?? [];
    }

    fileOf(extract) {
        return extract.file ? this.byKind.file.get(extract.file) ?? null : null;
    }
}

function push(map, key, value) {
    const list = map.get(key);
    if (list) list.push(value); else map.set(key, [value]);
}

export function newestFirst(a, b) {
    return (b.savedAt ?? 0) - (a.savedAt ?? 0) || a.id.localeCompare(b.id);
}

function byPosition(a, b) {
    return a.blockIndex - b.blockIndex || a.offset - b.offset || (a.createdAt ?? 0) - (b.createdAt ?? 0);
}
