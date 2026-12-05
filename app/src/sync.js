// Keeps the library in the browser up to date with iCloud (WEB_PLAN.md, step 2).
//
// A first visit reads the zone's whole change feed, the list's fields only, 200 records a page in
// the order they last changed, so a large library's newest extracts can come last. Where the
// owner has added indexes, a query for the newest extracts fills the list first, and the next
// page is queried as it scrolls; what a query brings is held in memory only, marked `partial`,
// until the feed brings the same record, and whatever the feed never brings (deleted meanwhile)
// goes when it finishes. The feed's progress is kept page by page, so a first visit cut short
// carries on from where it was. Later visits read only the changes since the kept token.

import { decode, decodeBody, decodeFile, LIST_KEYS, BODY_KEYS, FILE_KEYS, normalizeTagName, newRecordName, tagRecord, tagPairRecord, highlightRecord, linkRecord } from './records.js';
import { webAddress, cleanedForSaving, addressKey } from './address.js';
import { Library } from './library.js';
import { isMissingIndex, isExpiredToken, isConflict, isTransient } from './cloud.js';

/// What the kept copy's records were read as. A copy from before a kind of record was read (2:
/// saved filters) has passed those records' place in the feed, so the feed is read again from
/// the start, once, keeping everything meanwhile.
export const KEPT_VERSION = 2;

/// How often the page looks for changes while it's open; also whenever it comes back into view.
export const REFRESH_SECONDS = 5 * 60;

export class Sync {
    /// `cloud`: a `Cloud` (or a stand-in with the same methods); `kept`: an `IndexedDBKept` or
    /// `MemoryKept`. `onChange()` is called whenever the library changes, `onProgress({ pages,
    /// records, complete })` as the first fetch goes, `onRefused(error)` when a change that was
    /// waiting is refused once sent, and undone.
    constructor({ cloud, kept, onChange = () => {}, onProgress = () => {}, onRefused = () => {}, fetch = globalThis.fetch, locks = globalThis.navigator?.locks }) {
        this.cloud = cloud;
        this.kept = kept;
        this.library = new Library();
        this.onChange = onChange;
        this.onProgress = onProgress;
        this.onRefused = onRefused;
        // Changes made here that iCloud hasn't had yet, `{ key, op }`, oldest first: made while
        // offline, or while iCloud was busy. They're sent before the feed is read.
        this.waiting = [];
        this.sending = null;
        this.locks = locks;
        this.turn = Promise.resolve();
        this.fetch = fetch;
        this.token = null;
        this.complete = false;
        // Whether queries work: null until tried.
        this.canQuery = null;
        this.canQueryHighlights = null;
        this.lastQuery = null;
        this.running = null;
        this.progress = { pages: 0, records: 0, complete: false };
    }

    /// The kept copy, then the feed: from the start on a first visit, or the changes since.
    async start() {
        const saved = await this.kept.load();
        this.library.apply(saved.records);
        this.waiting = saved.waiting ?? [];
        this.token = saved.token;
        this.complete = saved.complete;
        if (saved.version < KEPT_VERSION) {
            this.token = null;
            await this.kept.save({ token: null, version: KEPT_VERSION });
        }
        this.progress = { pages: 0, records: this.library.ids().length, complete: this.complete };
        if (saved.records.length > 0) this.onChange();
        if (!this.complete) await this.newest();
        await this.refresh();
    }

    /// Reads the feed to its end from the kept token. One at a time: a call while one is running
    /// waits for it.
    refresh() {
        if (!this.running) {
            this.running = this.sendWaiting().then(() => this.readFeed()).finally(() => { this.running = null; });
        }
        return this.running;
    }

    /// Runs `work` when nothing else is reading the feed or saving, here or in another tab on the
    /// same kept copy. Without turns, a save answered after the feed had passed the record's
    /// deletion would keep a record no later change would ever take away.
    exclusively(work) {
        const name = this.kept.name;
        const run = () => (this.locks && name ? this.locks.request(name, work) : work());
        const result = this.turn.then(run);
        this.turn = result.catch(() => {});
        return result;
    }

    async readFeed() {
        while (await this.exclusively(() => this.readPage()));
    }

    /// One page of the feed, applied and kept. Returns whether there are more.
    async readPage() {
        let page;
        try {
            page = await this.cloud.changes(this.token, LIST_KEYS);
        } catch (error) {
            if (!isExpiredToken(error)) throw error;
            await this.startOver();
            return true;
        }
        const items = [];
        const remove = [];
        for (const record of page.records) {
            const item = decode(record);
            if (item?.kind === 'deleted') remove.push(item.id);
            else if (item) items.push(item);
            // A body changed on another device: the kept copy of its Markdown is stale.
            else if (record.recordType === 'CD_ExtractBody') remove.push(record.recordName);
        }
        this.overlayWaiting(items, remove);
        const changed = this.library.apply(items.concat(remove.map((id) => ({ kind: 'deleted', id }))));
        const more = page.more;
        const finishing = !more && !this.complete;
        if (finishing) this.dropPartial();
        await this.kept.save({
            put: items,
            remove,
            token: page.token,
            complete: this.complete || !more,
        });
        this.token = page.token;
        if (!this.complete) {
            this.progress = { pages: this.progress.pages + 1, records: this.library.ids().length, complete: !more };
            this.onProgress(this.progress);
        }
        const vanished = more ? false : await this.dropVanished();
        if (!more) this.complete = true;
        if (changed || finishing || vanished) this.onChange();
        return more;
    }

    /// Drops what was made here that the feed, now read to its end, never brought and iCloud no
    /// longer has. One that's still there is left for the feed to bring. Returns whether any went.
    async dropVanished() {
        const gone = [];
        for (const item of this.library.all().filter((i) => i.unseen)) {
            if (!(await this.cloud.record(item.id))) gone.push(item.id);
        }
        if (gone.length === 0) return false;
        this.library.apply(gone.map((id) => ({ kind: 'deleted', id })));
        await this.kept.save({ remove: gone });
        return true;
    }

    /// What queries brought that the whole feed didn't: deleted since, so gone.
    dropPartial() {
        const partial = this.library.all().filter((item) => item.partial).map((item) => item.id);
        if (partial.length > 0) this.library.apply(partial.map((id) => ({ kind: 'deleted', id })));
    }

    /// The token has expired: everything kept is dropped and the feed is read from the start.
    async startOver() {
        await this.kept.clear();
        // Changes not sent yet outlive the copy: they're still the person's.
        await this.kept.save({ version: KEPT_VERSION, wait: this.waiting });
        this.library = new Library();
        this.token = null;
        this.complete = false;
        this.progress = { pages: 0, records: 0, complete: false };
        this.onChange();
    }

    /// The next page of the newest extracts by query, while the first fetch is still under way;
    /// nothing once it's done, or where there are no indexes. Returns whether it brought any.
    async newest() {
        if (this.complete || this.canQuery === false) return false;
        if (this.lastQuery && !this.lastQuery.more) return false;
        let page;
        try {
            page = await this.cloud.newest(LIST_KEYS, this.lastQuery);
        } catch (error) {
            if (!isMissingIndex(error)) throw error;
            this.canQuery = false;
            return false;
        }
        this.canQuery = true;
        this.lastQuery = page;
        return this.applyPartial(page.records);
    }

    /// Records a query brought, except where the feed already has them: it may be newer.
    applyPartial(records) {
        const items = records.map(decode)
            .filter((item) => item && item.kind !== 'deleted' && !this.library.has(item.id))
            .map((item) => ({ ...item, partial: true }));
        if (items.length === 0) return false;
        this.library.apply(items);
        this.onChange();
        return true;
    }

    /// An extract's highlights: kept, or while the first fetch is under way, by query where it can be.
    async highlightsOf(extract) {
        if (!this.complete && this.canQueryHighlights !== false) {
            try {
                this.applyPartial(await this.cloud.highlights(extract.id, LIST_KEYS));
                this.canQueryHighlights = true;
            } catch (error) {
                if (!isMissingIndex(error)) throw error;
                this.canQueryHighlights = false;
            }
        }
        return this.library.highlightsOf(extract.id);
    }

    /// An extract's Markdown: kept from when it was last opened, or fetched by its body's name,
    /// from the record or, for a large one, its asset. Null where it has none.
    async body(extract) {
        if (!extract.body) return null;
        const kept = await this.kept.body(extract.body);
        if (kept != null) return kept;
        const record = await this.cloud.record(extract.body, BODY_KEYS);
        const body = decodeBody(record);
        if (!body) return null;
        let markdown = body.markdown;
        if (markdown == null && body.asset) {
            const response = await this.fetch(body.asset.url);
            if (!response.ok) throw new Error(`The article's text couldn't be downloaded (${response.status}).`);
            markdown = await response.text();
        }
        if (markdown != null) await this.kept.saveBody(extract.body, markdown);
        return markdown;
    }

    /// Marks an extract read or unread: at once here, then in iCloud, as the app does
    /// (`isRead` alone). Undone here, and the error thrown, where iCloud won't take it.
    async setRead(extract, isRead) {
        return this.change(extract, 'CD_Extract', { isRead }, { CD_isRead: { value: isRead ? 1 : 0, type: 'INT64' } });
    }

    /// Where the reader is in an extract, from 0 to 1 of the distance that can be scrolled, as
    /// the app keeps it (`progress` alone).
    async setProgress(extract, progress) {
        const value = Math.min(Math.max(Number(progress) || 0, 0), 1);
        return this.change(extract, 'CD_Extract', { progress: value }, { CD_progress: { value, type: 'DOUBLE' } });
    }

    /// Tags an extract with `name`: the tag of that name, ignoring case and accents, if there is
    /// one, as the app finds it, or a new one saved with the pair, all or nothing. Nothing is
    /// saved where the extract already has it. Returns the tag.
    async addTag(extract, name, newName = newRecordName) {
        const trimmed = (name ?? '').trim();
        if (!trimmed) throw new Error('A tag needs a name.');
        const existing = this.library.tagNamed(normalizeTagName(trimmed));
        if (existing && this.library.pairsOf(extract.id, existing.id).length > 0) return existing;
        const records = [];
        let tag = existing;
        if (!tag) {
            const record = tagRecord(newName(), trimmed);
            records.push(record);
            tag = decode(record);
        }
        const pair = tagPairRecord(newName(), extract.id, tag.id);
        records.push(pair);
        await this.make(records);
        return this.library.get(tag.id);
    }

    /// Takes a tag off an extract: the pair goes, the tag stays, as in the app.
    async removeTag(extract, tagID) {
        const pairs = this.library.pairsOf(extract.id, tagID);
        if (pairs.length === 0) return;
        await this.unmake(pairs);
    }

    /// Highlights a passage (`anchorFor`'s anchor) of an extract. Returns the highlight.
    async addHighlight(extract, anchor, newName = newRecordName) {
        const [highlight] = await this.make([highlightRecord(newName(), extract.id, anchor)]);
        return highlight;
    }

    /// A highlight's note; a blank one is no note, as in the app.
    async setNote(highlight, note) {
        const value = (note ?? '').trim() || null;
        if (value === (highlight.note ?? null)) return highlight;
        return this.change(highlight, 'CD_Highlight', { note: value }, {
            CD_note: { value, type: 'STRING' },
            CD_modifiedAt: { value: Date.now(), type: 'TIMESTAMP' },
        });
    }

    async removeHighlight(highlight) {
        await this.unmake([highlight]);
    }

    /// Saves a link for the app to extract. Returns `{ extract, isNew }`: the one already saved for
    /// that page where there is one, left as it is.
    async saveLink(typed, newName = newRecordName) {
        const address = webAddress(typed);
        if (!address) throw new Error("That isn't a web address.");
        // Before the whole library is here, whether it's saved already can't be told.
        if (!this.complete) throw new Error('Wait for your library to finish loading.');
        // What another device saved meanwhile; offline, the kept copy is what there is.
        try {
            await this.refresh();
        } catch (error) {
            if (!isTransient(error)) throw error;
        }
        const url = cleanedForSaving(address);
        const key = addressKey(url);
        const existing = this.library.extracts().find((e) => e.url && addressKey(e.url) === key);
        if (existing) return { extract: existing, isNew: false };
        const [extract] = await this.make([linkRecord(newName(), url)]);
        return { extract, isNew: true };
    }

    /// Saves new records, shown at once. Returns them decoded.
    async make(records) {
        const added = records.map(decode);
        this.library.apply(added);
        this.onChange();
        await this.submit({ type: 'make', records });
        return added.map((item) => this.library.get(item.id) ?? item);
    }

    /// Deletes records, gone at once here.
    async unmake(items) {
        this.library.apply(items.map((item) => ({ kind: 'deleted', id: item.id })));
        this.onChange();
        await this.submit({ type: 'unmake', items });
    }

    /// One change to one record: `values` on the kept copy at once, `fields` saved to iCloud.
    async change(item, recordType, values, fields) {
        const before = this.library.get(item.id) ?? item;
        this.library.apply([{ ...before, ...values }]);
        this.onChange();
        await this.submit({ type: 'change', id: item.id, recordType, values, fields, before });
        return this.library.get(item.id) ?? { ...before, ...values };
    }

    // Sending changes ------------------------------------------------------------------------

    /// A change already shown here, sent to iCloud. Where it can't be sent for now (offline, or
    /// iCloud busy), it's kept waiting, with what it changed, and sent later in the order made;
    /// where iCloud refuses it, it's undone here and the error thrown. Changes made while others
    /// wait queue behind them, so none overtakes another.
    async submit(op) {
        if (this.waiting.length === 0) {
            try {
                await this.exclusively(() => this.send(op));
                this.onChange();
                // Takes the token past what was made, so a deletion from now on is in the feed.
                if (op.type === 'make') this.refresh().catch(() => {});
                return;
            } catch (error) {
                if (!isTransient(error)) {
                    this.undo(op);
                    this.onChange();
                    throw error;
                }
            }
        }
        await this.wait(op);
        this.onChange();
    }

    /// Keeps a change waiting, with the records as it left them, in one save. A change to a
    /// record whose last waiting change was to it too is folded into that one: a reading
    /// position moved fifty times while offline is one change.
    async wait(op) {
        const last = this.waiting[this.waiting.length - 1];
        let entry;
        if (op.type === 'change' && last?.op.type === 'change' && last.op.id === op.id) {
            entry = { key: last.key, op: { ...last.op, values: { ...last.op.values, ...op.values }, fields: { ...last.op.fields, ...op.fields } } };
            this.waiting[this.waiting.length - 1] = entry;
        } else {
            entry = { key: (last?.key ?? 0) + 1, op };
            this.waiting.push(entry);
        }
        const put = [];
        const remove = [];
        if (op.type === 'change') { const item = this.library.get(op.id); if (item) put.push(item); }
        if (op.type === 'make') for (const record of op.records) { const item = this.library.get(record.recordName); if (item) put.push(item); }
        if (op.type === 'unmake') remove.push(...op.items.map((item) => item.id));
        await this.kept.save({ put, remove, wait: [entry] });
    }

    /// The changes waiting, sent in order. One that can't be sent for now stops the rest till
    /// next time; one iCloud refuses is undone and reported, and the rest go on.
    sendWaiting() {
        if (!this.sending) {
            this.sending = (async () => {
                let sentAny = false;
                while (this.waiting.length > 0) {
                    const entry = this.waiting[0];
                    try {
                        await this.exclusively(() => this.send(entry.op));
                    } catch (error) {
                        if (isTransient(error)) return;
                        this.undo(entry.op);
                        await this.keepUndone(entry.op);
                        this.onRefused(error);
                    }
                    this.waiting.shift();
                    await this.kept.save({ sent: [entry.key] });
                    sentAny = true;
                    this.onChange();
                }
                return sentAny;
            })().finally(() => { this.sending = null; });
        }
        return this.sending;
    }

    /// One change, to iCloud, and the kept copy as iCloud confirms it. Throws where it isn't taken.
    async send(op) {
        if (op.type === 'make') return this.sendMake(op.records);
        if (op.type === 'unmake') return this.sendUnmake(op.items);
        return this.sendChange(op);
    }

    async sendMake(records) {
        let answer;
        try {
            answer = await this.cloud.create(records);
        } catch (error) {
            // Sent before, its answer lost on the way back: they're there already.
            if (!['CONFLICT', 'EXISTS'].includes(error.code)) throw error;
            answer = await Promise.all(records.map((r) => this.cloud.record(r.recordName, LIST_KEYS)));
            if (answer.some((r) => !r)) throw error;
        }
        const kept = (answer ?? []).map(decode).filter(Boolean);
        // What iCloud didn't confirm isn't kept: no sync would ever take it away again.
        if (!records.every((r) => kept.some((k) => k.id === r.recordName))) throw new Error("iCloud didn't confirm it.");
        // The feed hasn't brought these yet. A record made and deleted since the kept token
        // isn't in the feed at all, not even as a deletion (measured on iCloud), so until
        // the feed brings one it's marked, and `dropVanished` looks for it by name.
        // A change made to one while it waited is kept on top of what iCloud confirmed.
        const unseen = kept.map((item) => ({ ...item, ...this.waitingValues(item.id), unseen: true }));
        this.library.apply(unseen);
        await this.kept.save({ put: unseen });
    }

    async sendUnmake(items) {
        await this.cloud.remove(items.map((item) => item.id));
        // Again: a page of the feed read meanwhile may have brought them back.
        this.library.apply(items.map((item) => ({ kind: 'deleted', id: item.id })));
        await this.kept.save({ remove: items.map((item) => item.id) });
    }

    /// Saved as of the record's change tag. Where the record changed elsewhere meanwhile, its
    /// newer copy is fetched and the change saved again on top of it, once: a person's latest
    /// choice wins over an older one, and only the fields changed here are written.
    async sendChange({ id, recordType, values, fields, before }) {
        const current = this.library.get(id) ?? { ...before, ...values };
        let saved;
        let base = current;
        try {
            saved = await this.cloud.save(id, recordType, current.tag, fields);
        } catch (error) {
            if (!isConflict(error)) throw error;
            const newer = decode(await this.cloud.record(id, LIST_KEYS));
            if (!newer || newer.kind === 'deleted') throw error;
            saved = await this.cloud.save(id, recordType, newer.tag, fields);
            base = newer;
        }
        const changed = { ...base, ...values, ...this.waitingValues(id), tag: saved?.recordChangeTag ?? current.tag };
        this.library.apply([changed]);
        await this.kept.save({ put: [changed] });
    }

    /// A change taken back here: one iCloud refused.
    undo(op) {
        if (op.type === 'make') this.library.apply(op.records.map((r) => ({ kind: 'deleted', id: r.recordName })));
        else if (op.type === 'unmake') this.library.apply(op.items);
        else this.library.apply([op.before]);
    }

    /// The kept copy as `undo` left the library.
    async keepUndone(op) {
        if (op.type === 'make') await this.kept.save({ remove: op.records.map((r) => r.recordName) });
        else if (op.type === 'unmake') await this.kept.save({ put: op.items });
        else await this.kept.save({ put: [op.before] });
    }

    /// The values changes still waiting give a record, so what the feed or iCloud brings doesn't
    /// hide them before they're sent.
    waitingValues(id) {
        const values = {};
        for (const { op } of this.waiting) if (op.type === 'change' && op.id === id) Object.assign(values, op.values);
        return values;
    }

    /// A page of the feed with what's waiting on top: changed values kept, a record deleted here
    /// left deleted.
    overlayWaiting(items, remove) {
        if (this.waiting.length === 0) return;
        const deleted = new Set(this.waiting.flatMap(({ op }) => (op.type === 'unmake' ? op.items.map((i) => i.id) : [])));
        for (let i = items.length - 1; i >= 0; i--) {
            if (deleted.has(items[i].id)) { remove.push(items[i].id); items.splice(i, 1); continue; }
            Object.assign(items[i], this.waitingValues(items[i].id));
        }
    }

    /// The file an extract came from (a PDF, a book), as `{ name, contentType, blob }`, fetched
    /// when asked for and not kept: files can be large. Null where it has none, or it's gone.
    async file(extract) {
        const kept = this.library.fileOf(extract);
        if (!kept) return null;
        const file = decodeFile(await this.cloud.record(kept.id, FILE_KEYS));
        if (!file) return null;
        const type = file.contentType ?? kept.contentType ?? 'application/octet-stream';
        let blob = null;
        if (file.base64) {
            const binary = atob(file.base64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            blob = new Blob([bytes], { type });
        } else if (file.asset) {
            const response = await this.fetch(file.asset.url);
            if (!response.ok) throw new Error(`The file couldn't be downloaded (${response.status}).`);
            blob = new Blob([await response.arrayBuffer()], { type });
        }
        return blob ? { name: file.name ?? kept.name ?? 'File', contentType: type, blob } : null;
    }

    /// Looks for changes on coming back to the page and every few minutes while it's open.
    /// Returns a function that stops it.
    watch(target = globalThis.window, every = REFRESH_SECONDS) {
        const refresh = () => { this.refresh().catch(() => {}); };
        const onVisible = () => { if (target.document?.visibilityState !== 'hidden') refresh(); };
        target.addEventListener('focus', refresh);
        // Back online: what waited is sent, and the feed read.
        target.addEventListener('online', refresh);
        target.document?.addEventListener('visibilitychange', onVisible);
        const timer = setInterval(refresh, every * 1000);
        return () => {
            target.removeEventListener('focus', refresh);
            target.removeEventListener('online', refresh);
            target.document?.removeEventListener('visibilitychange', onVisible);
            clearInterval(timer);
        };
    }
}
