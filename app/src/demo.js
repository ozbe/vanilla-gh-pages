// A made-up library for trying the page without signing in (`index.html#demo`): the same shape
// of records CloudKit gives, none of them anyone's. Kept in memory only.

const WORDS = 'river garden signal harbour lantern copper meadow archive orbit pocket canvas thunder velvet compass marble cedar ember quartz'.split(' ');
const SITES = ['example.com', 'www.example.org', 'news.example.net', 'blog.example.dev', 'magazine.example'];
const TAGS = ['Programming', 'Design', 'Cooking', 'Science', 'Travel', 'Música'];

function field(value) {
    if (typeof value === 'number') return { value, type: 'INT64' };
    return { value, type: 'STRING' };
}

function record(recordType, recordName, fields) {
    return {
        recordName, recordType, recordChangeTag: '1',
        fields: Object.fromEntries(Object.entries(fields).filter(([, v]) => v != null).map(([k, v]) => [k, field(v)])),
    };
}

function words(seed, count) {
    const out = [];
    for (let i = 0; i < count; i++) out.push(WORDS[(seed * 7 + i * 13) % WORDS.length]);
    return out.join(' ');
}

export function demoRecords(count = 600) {
    const records = [];
    const now = Date.parse('2026-11-29T00:00:00Z');
    TAGS.forEach((name, i) => records.push(record('CD_Tag', `tag-${i}`, { CD_name: name, CD_normalizedName: name.toLowerCase() })));
    for (let i = 0; i < count; i++) {
        const site = SITES[i % SITES.length];
        const title = i % 41 === 7 ? null : `${words(i, 3 + (i % 9))}`.replace(/^./, (c) => c.toUpperCase());
        records.push(record('CD_Extract', `extract-${i}`, {
            CD_title: title,
            CD_url: `https://${site}/${words(i, 2).replace(' ', '-')}-${i}`,
            CD_siteName: site,
            CD_byline: i % 3 === 0 ? 'A. Writer' : null,
            CD_excerpt: i % 5 === 4 ? null : `${words(i + 3, 12 + (i % 30))}.`,
            CD_summary: i % 4 === 0 ? `${words(i + 5, 30)}.` : null,
            CD_keyPoints: i % 4 === 0 ? `- ${words(i, 6)}\n- ${words(i + 1, 8)}` : null,
            CD_savedAt: now - i * 3_600_000 * 7,
            CD_timestamp: now - i * 3_600_000 * 7,
            CD_isRead: i % 3 === 0 ? 1 : 0,
            CD_wordCount: (i * 137) % 4000,
            CD_isPaywalled: i % 29 === 0 ? 1 : 0,
            CD_isRightToLeft: 0,
            CD_progress: i === 2 ? 0.5 : 0,
            CD_body: i % 41 === 40 ? null : `body-${i}`,
        }));
        if (i % 4 === 1) records.push(record('CDMR', `pair-${i}`, { CD_entityNames: 'Extract:Tag', CD_recordNames: `extract-${i}:tag-${i % TAGS.length}` }));
        if (i % 9 === 2) records.push(record('CDMR', `pair2-${i}`, { CD_entityNames: 'Tag:Extract', CD_recordNames: `tag-${(i + 2) % TAGS.length}:extract-${i}` }));
    }
    records.push(record('CD_Highlight', 'highlight-1', {
        CD_extract: 'extract-1', CD_quote: 'a highlighted passage', CD_prefix: 'This paragraph holds ',
        CD_suffix: ' that was', CD_note: 'A note on the passage.', CD_color: 'yellow', CD_blockIndex: 0, CD_offset: 0,
    }));
    records.push(record('CD_Highlight', 'highlight-2', {
        CD_extract: 'extract-1', CD_quote: 'words that were edited away', CD_color: 'yellow', CD_blockIndex: 0, CD_offset: 0,
    }));
    // Saved filters as the app writes them: favourites, one that isn't, one narrowing by a kind
    // only the app can, and Discover's, which isn't shown.
    const scope = (fields) => JSON.stringify({ extracts: { _0: {
        isRead: true, isUnread: true, noTags: false, onlyHighlighted: false, onlyPreviews: false, searchText: '', tagNames: [], ...fields,
    } } });
    const saved = [
        ['To Read', 'book', scope({ isRead: false }), { CD_isFavorite: 1 }],
        ['Design to read', '🎨', scope({ isRead: false, tagNames: ['Design'] }), { CD_isFavorite: 1 }],
        ['Example.com', 'globe', scope({ hosts: ['example.com'] }), { CD_isFavorite: 0, CD_showsCount: 0 }],
        ['Recipes', 'fork.knife', scope({ kind: 'recipe' }), { CD_isFavorite: 0 }],
        ['New posts', 'newspaper', JSON.stringify({ discover: { _0: { hidePromotions: false, hosts: [], newOnly: true } } }), { CD_place: 'discover' }],
    ];
    saved.forEach(([name, symbol, criteria, rest], i) => records.push(record('CD_SavedFilter', `saved-${i}`, {
        CD_id: `8F5C1C2E-0000-4000-8000-00000000000${i}`, CD_name: name, CD_symbol: symbol, CD_criteria: criteria,
        CD_place: 'extracts', CD_includesSearch: 0, CD_showsCount: 1, CD_order: i, ...rest,
    })));
    return records;
}

/// An article's Markdown, made up, with what the reader must handle: headings, a picture with its
/// size, a PDF figure only the app can draw, a list, a quote, code, a table and a link.
export function demoMarkdown(i) {
    const paragraph = (n) => `${words(i + n, 40 + (n * 7) % 30)}.`.replace(/^./, (c) => c.toUpperCase());
    return [
        paragraph(1),
        'This paragraph holds a highlighted passage that was marked in the app, with **bold** and _italic_ words and [a link](https://example.com/more).',
        '## ' + words(i + 2, 3),
        paragraph(2),
        `![A made-up landscape](${new URL('demo-picture.svg', import.meta.url).href} "800x400")`,
        '![Figure 3: A chart](vanillaextract://figure/ab12cd34?page=2&rect=72,310,451,220 "451x220")',
        paragraph(3),
        '- ' + words(i + 4, 5) + '\n- ' + words(i + 5, 7) + '\n- ' + words(i + 6, 4),
        '> ' + paragraph(4),
        '```swift\nlet extract = Extract()\nprint(extract.title)\n```',
        '| Name | Count |\n|---|---:|\n| ' + words(i, 1) + ' | 3 |\n| ' + words(i + 1, 1) + ' | 12 |',
        ...[5, 6, 7, 8, 9, 10, 11, 12].map(paragraph),
    ].join('\n\n');
}

function base64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary);
}

/// A stand-in for `Cloud`: the feed in pages of 200, slowly, so the first visit's progress shows.
export class DemoCloud {
    constructor(records = demoRecords(), delay = 150) {
        this.records = records;
        this.delay = delay;
        this.made = new Map();
    }

    /// A moment, as a request takes; with the browser offline, the error iCloud's would give, so
    /// changes made here wait as they would.
    async pause() {
        await new Promise((resolve) => setTimeout(resolve, this.delay));
        if (globalThis.navigator?.onLine === false) throw Object.assign(new Error('offline'), { code: 'NETWORK_ERROR' });
    }

    async user() { return { userRecordName: 'demo' }; }
    whenSignedIn() { return new Promise(() => {}); }
    whenSignedOut() { return new Promise(() => {}); }

    async changes(token) {
        await this.pause();
        const start = token ? Number(token) : 0;
        const end = Math.min(this.records.length, start + 200);
        return { records: this.records.slice(start, end), token: String(end), more: end < this.records.length };
    }

    async newest() {
        throw Object.assign(new Error("Field 'recordName' is not marked queryable"), { code: 'BAD_REQUEST' });
    }

    async highlights() {
        throw Object.assign(new Error("Field 'CD_extract' is not marked queryable"), { code: 'BAD_REQUEST' });
    }

    /// Saves to the made-up library, in memory; nothing leaves the page.
    async save(recordName, recordType, recordChangeTag, fields) {
        await this.pause();
        return { recordName, recordType, recordChangeTag: String(Date.now()), fields };
    }

    async create(records) {
        await this.pause();
        const made = records.map((r) => ({ ...r, recordChangeTag: String(Date.now()) }));
        for (const r of made) this.made.set(r.recordName, r);
        return made;
    }

    async remove(names) {
        await this.pause();
        for (const name of names) this.made.delete(name);
    }

    async record(name) {
        await this.pause();
        if (this.made.has(name)) return this.made.get(name);
        const i = /^body-(\d+)$/.exec(name)?.[1];
        if (i == null) return null;
        return record('CD_ExtractBody', name, { CD_extract: `extract-${i}`, CD_markdown: base64(demoMarkdown(Number(i))) });
    }
}
