// The library page (WEB_PLAN.md, step 3): signed out, what the page is and Apple's sign-in;
// signed in, filters, the list and (step 4) the reader, kept up to date by `Sync`. Everything
// from the library goes in as text (`textContent`), never as markup.

import * as config from '../config.js';
import { Cloud, pageConfig, isTransient } from './cloud.js';
import { IndexedDBKept, MemoryKept, databaseName, askToBeKept } from './kept.js';
import { Sync } from './sync.js';
import { filterExtracts, filterTitle, listSubtitle, rowTitle, sites, isLikelyPreview } from './filters.js';
import { savedFilters, symbolText, appOnlyNote } from './savedFilters.js';
import * as Reader from './reader.js';
import { anchorFor } from './anchor.js';
import { THEMES, FONTS, SCALES, readStyle, isStandard, stepScale, styleProperties, STYLE_PROPERTIES } from './readerStyle.js';

const $ = (id) => document.getElementById(id);
const SITES_SHOWN = 12;

const state = {
    filter: { kind: 'all' },
    query: '',
    selected: null,
    showAllSites: false,
    showOtherSaved: false,
    shown: [],
};

let sync = null;

// Remembered per browser: the filter last chosen. Storage can be unavailable; then it isn't.
function remember(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}
function forget(key) {
    try { localStorage.removeItem(key); } catch {}
}
function recall(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
        if (value == null || value === false) continue;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        // Through the style object, which the page's Content Security Policy allows, where a
        // style attribute written as text isn't.
        else if (key === 'style') node.style.cssText = value;
        else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
        else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of children) if (child != null) node.append(child);
    return node;
}

function setState(name) {
    document.body.dataset.state = name;
    $('welcome').hidden = name !== 'signed-out';
    $('app').hidden = name !== 'signed-in';
}

function setPane(pane) {
    document.body.dataset.pane = pane;
    // On a phone the pane that had the keys is gone; they go to the one that shows, rather than
    // back to the top of the page.
    const focused = document.activeElement;
    if (focused && focused !== document.body && focused.getClientRects().length === 0) {
        const target = pane === 'reader' ? $('reader-body')
            : pane === 'filters' ? $('filter-list').querySelector('[aria-current="true"]') : $('list');
        target?.focus({ preventScroll: true });
    }
}

/// Hides or shows the sidebar beside the list, as the Mac's sidebar button does, and remembers it.
/// Until it's chosen, it shows where there's room for three columns.
function setSidebar(shown, keep = true) {
    document.body.dataset.sidebar = shown ? 'shown' : 'hidden';
    // Over the list, it's passing: what's kept is the choice for a window with room for it.
    if (keep && !sidebarIsOver()) remember('sidebar', shown);
    requestAnimationFrame(drawRows);
}

/// Whether the window is too narrow for three columns, so the sidebar shows over the list.
function sidebarIsOver() {
    return window.matchMedia('(min-width: 721px) and (max-width: 900px)').matches;
}

// Signing in and out ---------------------------------------------------------------------------

async function main() {
    // Inside another page's frame, that page could lay itself over Vanilla and steer a signed-in
    // person's clicks; GitHub Pages can't send the header that forbids framing, so it doesn't start.
    if (window.top !== window.self) {
        $('loading').replaceChildren(el('span', {},
            'Vanilla doesn’t open inside another page.', el('br'),
            el('a', { href: location.href, target: '_blank', rel: 'noopener noreferrer', text: 'Open Vanilla in its own tab' })));
        return;
    }
    // Keeps the page's files, so it opens offline too (sw.js).
    navigator.serviceWorker?.register('sw.js').catch(() => {});
    if (location.hash === '#demo') {
        const { DemoCloud } = await import('./demo.js');
        $('apple-sign-out-button').textContent = 'Made-up library';
        return start(new DemoCloud(), new MemoryKept());
    }
    const environment = pageConfig(config).environment;
    let cloud;
    try {
        cloud = new Cloud(CloudKit, pageConfig(config));
    } catch (error) {
        // CloudKit JS didn't load: offline, most likely.
        return startOffline(environment) || showWelcome("iCloud couldn't be reached. Check your connection and reload.");
    }
    let user;
    try {
        user = await cloud.user();
    } catch (error) {
        if (isTransient(error) && startOffline(environment)) return;
        return showWelcome(signInProblem(error));
    }
    if (!user) {
        showWelcome();
        user = await cloud.whenSignedIn();
    }
    const kept = new IndexedDBKept(databaseName(user.userRecordName, cloud.environment));
    if (cloud.environment !== 'production') {
        document.title = `Vanilla (${cloud.environment})`;
        $('environment').hidden = false;
        $('environment').textContent = `${cloud.environment[0].toUpperCase()}${cloud.environment.slice(1)} data, as builds from Xcode use`;
    }
    // Whose kept copy to open next time if iCloud can't be reached then. Only its name, which
    // is already the kept copy's.
    remember(`signedIn-${cloud.environment}`, { userRecordName: user.userRecordName });
    cloud.whenSignedOut().then(async () => {
        forget(`signedIn-${cloud.environment}`);
        await kept.clear().catch(() => {});
        location.reload();
    });
    askToBeKept();
    start(cloud, kept);
}

/// Opens the library kept in this browser for whoever last signed in here, when iCloud can't be
/// reached to sign in: read it, change it, and the changes wait. Back online, the page starts
/// again, signed in, and sends them. Returns whether there was one to open.
function startOffline(environment) {
    const last = recall(`signedIn-${environment}`);
    if (!last?.userRecordName) return false;
    const offline = () => Promise.reject(Object.assign(new Error('offline'), { code: 'NETWORK_ERROR' }));
    const cloud = new Proxy({ environment }, {
        get: (target, key) => (key in target ? target[key] : key === 'then' ? undefined : offline),
    });
    $('apple-sign-out-button').hidden = true;
    window.addEventListener('online', () => { persistProgress(); location.reload(); }, { once: true });
    start(cloud, new IndexedDBKept(databaseName(last.userRecordName, environment)));
    return true;
}

function signInProblem(error) {
    const code = error?.ckErrorCode || error?.code;
    if (code === 'AUTHENTICATION_FAILED' || code === 'ACCESS_DENIED') {
        return "Your iCloud data can't be read from the web. With Advanced Data Protection on, turn on Access iCloud Data on the Web, then reload.";
    }
    return `Signing in didn't work (${code || error?.message || 'unknown error'}). Reload to try again.`;
}

function showWelcome(problem) {
    setState('signed-out');
    $('welcome-error').hidden = !problem;
    $('welcome-error').textContent = problem ?? '';
}

// The library ----------------------------------------------------------------------------------

function start(cloud, kept) {
    const saved = recall('filter');
    if (saved && ['all', 'unread', 'tag', 'site', 'saved'].includes(saved.kind)) state.filter = saved;
    applyReaderStyle(readStyle(recall('readerStyle')));
    const sidebar = recall('sidebar');
    setSidebar(!sidebarIsOver() && (typeof sidebar === 'boolean' ? sidebar : window.innerWidth > 1100), false);
    setState('signed-in');
    sync = new Sync({
        cloud, kept, onChange: scheduleRender, onProgress: showProgress,
        onRefused: (error) => syncStatus(`A change that waited was refused by iCloud, so it's undone here (${error.code || error.message}).`, true),
    });
    bindEvents();
    render();
    // While the kept copy is checked against iCloud, which can take a while, rather than nothing.
    $('sync-status').textContent = 'Updating…';
    sync.start()
        .then(() => {
            showProgress(null);
            syncStatus('Up to date');
        })
        .catch((error) => {
            if (isTransient(error)) showWaiting();
            else syncStatus(`Couldn't update: ${error.code || error.message}`, true);
        });
    sync.watch(window);
    setInterval(() => { if (!showWaiting() && sync.complete && !sync.running) syncStatus(updatedAgo()); }, 30000);
    window.addEventListener('offline', showWaiting);
    window.addEventListener('online', () => { if (!showWaiting()) syncStatus('Updating…'); });
    // The changes are kept in the browser, but one that clears its storage would lose them.
    window.addEventListener('beforeunload', (event) => {
        if (sync.waiting.length > 0) { event.preventDefault(); event.returnValue = ''; }
    });
}

/// The status while offline or with changes waiting; returns whether it showed one.
function showWaiting() {
    const n = sync?.waiting.length ?? 0;
    const changes = `${n.toLocaleString()} ${n === 1 ? 'change' : 'changes'}`;
    let text = null;
    if (navigator.onLine === false) text = n > 0 ? `Offline · ${changes} waiting` : 'Offline · showing what’s kept here';
    else if (n > 0) text = `${changes} waiting to be sent`;
    if (text == null) return false;
    $('sync-status').textContent = text;
    return true;
}

let lastUpdate = null;
function syncStatus(text, isError = false) {
    if (!isError) lastUpdate = Date.now();
    $('sync-status').textContent = text;
}
function updatedAgo() {
    const minutes = Math.round((Date.now() - lastUpdate) / 60000);
    return minutes < 1 ? 'Up to date' : `Updated ${minutes} min ago`;
}

function showProgress(progress) {
    const box = $('progress');
    if (!progress || progress.complete) {
        box.hidden = true;
        return;
    }
    box.hidden = false;
    // About 1 page in 150 records kept, from step 1; a guess for the bar, not a promise.
    const fraction = Math.min(0.95, progress.pages / Math.max(progress.pages + 20, 260));
    $('progress-fill').style.width = `${Math.round(fraction * 100)}%`;
    const extracts = sync.library.count('extract');
    $('progress-text').textContent = extracts > 0
        ? `Loading your library… ${extracts.toLocaleString()} extracts so far`
        : 'Loading your library for the first time. This takes a few minutes; next time it opens at once.';
    syncStatus('Loading…');
}

let renderQueued = false;
function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
        renderQueued = false;
        render();
    });
}

function render() {
    const library = sync.library;
    if (state.filter.kind === 'tag' && !library.get(state.filter.id) && sync.complete) state.filter = { kind: 'all' };
    const saved = savedFilters(library);
    if (state.filter.kind === 'saved' && !saved.some((f) => f.id === state.filter.id) && sync.complete) state.filter = { kind: 'all' };
    // Unread is listed once: where a saved filter is just that, it stands in for the page's own.
    const unread = saved.find(isJustUnread);
    if (unread && state.filter.kind === 'unread') state.filter = { kind: 'saved', id: unread.id };
    state.shown = filterExtracts(library, state.filter, state.query);
    renderFilters(library, saved);
    renderList();
    renderReader();
    const waiting = showWaiting();
    if (wasWaiting && !waiting) syncStatus('Up to date');
    wasWaiting = waiting;
}
let wasWaiting = false;

function renderFilters(library, saved) {
    const all = library.extracts();
    const items = [filterButton({ kind: 'all' }, 'All', all.length)];
    if (!saved.some(isJustUnread)) items.push(filterButton({ kind: 'unread' }, 'Unread', all.filter((e) => !e.isRead).length));
    if (saved.length > 0) {
        // As the sidebar has them: favourites, then the rest behind More.
        items.push(el('li', { class: 'section' }, el('h2', { text: 'Saved Filters' })));
        const favorites = saved.filter((f) => f.isFavorite);
        const others = saved.filter((f) => !f.isFavorite);
        const chosen = (f) => state.filter.kind === 'saved' && state.filter.id === f.id;
        const shown = [...favorites, ...others.filter((f) => state.showOtherSaved || chosen(f))];
        for (const f of shown) items.push(savedFilterButton(library, f));
        if (others.length > 0) {
            items.push(el('li', {}, el('button', {
                class: 'more', type: 'button',
                text: state.showOtherSaved ? 'Fewer' : `More (${others.length.toLocaleString()})`,
                onclick: () => { state.showOtherSaved = !state.showOtherSaved; render(); },
            })));
        }
    }
    const tags = library.tags();
    if (tags.length > 0) {
        items.push(el('li', { class: 'section' }, el('h2', { text: 'Tags' })));
        for (const tag of tags) items.push(filterButton({ kind: 'tag', id: tag.id }, tag.name, tag.count));
    }
    const siteList = sites(all);
    if (siteList.length > 0) {
        items.push(el('li', { class: 'section' }, el('h2', { text: 'Sites' })));
        const shown = state.showAllSites ? siteList : siteList.slice(0, SITES_SHOWN);
        // The chosen site stays listed even when it's past the first few.
        if (state.filter.kind === 'site' && !shown.some((s) => s.name === state.filter.id)) {
            const chosen = siteList.find((s) => s.name === state.filter.id);
            if (chosen) shown.push(chosen);
        }
        for (const s of shown) items.push(filterButton({ kind: 'site', id: s.name }, s.name, s.count));
        if (siteList.length > SITES_SHOWN) {
            items.push(el('li', {}, el('button', {
                class: 'more', type: 'button',
                text: state.showAllSites ? 'Fewer Sites' : `All ${siteList.length.toLocaleString()} Sites`,
                onclick: () => { state.showAllSites = !state.showAllSites; render(); },
            })));
        }
    }
    $('filter-list').replaceChildren(...items);
}

/// Whether a saved filter lists exactly what the page's own Unread does: unread, nothing else.
function isJustUnread(saved) {
    const s = saved.scope;
    return !s.isRead && s.isUnread && s.tagNames.length === 0 && !s.noTags && !s.onlyPreviews
        && !s.onlyHighlighted && s.kind == null && s.hosts.length === 0
        && (s.searchText === '' || !saved.includesSearch);
}

function sameFilter(a, b) {
    return a.kind === b.kind && (a.id ?? null) === (b.id ?? null);
}

function filterButton(filter, name, count, symbol = null) {
    const current = sameFilter(filter, state.filter);
    return el('li', {}, el('button', {
        type: 'button',
        'aria-current': current ? 'true' : null,
        onclick: () => chooseFilter(filter),
    },
    symbol == null ? null : el('span', { class: 'symbol', text: symbol, 'aria-hidden': 'true' }),
    el('span', { class: 'name', text: name }),
    count == null ? null : el('span', { class: 'n', text: count.toLocaleString() })));
}

/// A saved filter's row: its symbol, and its count where it shows one, counting its own search
/// where it has one, as the app's chip does.
function savedFilterButton(library, saved) {
    const filter = { kind: 'saved', id: saved.id };
    const count = saved.showsCount
        ? filterExtracts(library, filter, saved.includesSearch ? saved.scope.searchText : '').length
        : null;
    return filterButton(filter, saved.name, count, symbolText(saved));
}

function chooseFilter(filter) {
    // A saved filter with its own search puts it in the search box; one without keeps what's there.
    if (filter.kind === 'saved') {
        const saved = savedFilters(sync.library).find((f) => f.id === filter.id);
        if (saved?.includesSearch) {
            state.query = saved.scope.searchText;
            $('search').value = state.query;
        }
    }
    state.filter = filter;
    remember('filter', filter);
    $('list').scrollTop = 0;
    setPane('list');
    if (sidebarIsOver()) setSidebar(false);
    render();
}

// The list draws only the rows on screen: thousands of extracts scroll as smoothly as ten.

let rowHeight = 132;

function renderList() {
    const library = sync.library;
    const title = filterTitle(library, state.filter);
    $('list-title').textContent = title;
    $('back-label').textContent = title;
    $('list-count').textContent = state.shown.length.toLocaleString();
    const note = state.filter.kind === 'saved' ? appOnlyNote(savedFilters(library).find((f) => f.id === state.filter.id)) : null;
    $('list-note').hidden = !note;
    $('list-note').textContent = note ?? '';
    rowHeight = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--row-height')) || 132;
    $('list-space').style.height = `${state.shown.length * rowHeight}px`;
    const empty = $('list-empty');
    empty.hidden = state.shown.length > 0 || (!sync.complete && library.count('extract') === 0);
    empty.textContent = state.query ? `No Results for “${state.query}”` : state.filter.kind === 'unread' ? 'All Read' : 'No Extracts';
    drawRows();
}

function drawRows() {
    const list = $('list');
    const first = Math.max(0, Math.floor(list.scrollTop / rowHeight) - 5);
    const last = Math.min(state.shown.length, Math.ceil((list.scrollTop + list.clientHeight) / rowHeight) + 5);
    const rows = [];
    for (let i = first; i < last; i++) rows.push(row(state.shown[i], i));
    $('list-space').replaceChildren(...rows);
    const selected = state.shown.findIndex((e) => e.id === state.selected);
    if (selected >= 0) list.setAttribute('aria-activedescendant', `row-${state.shown[selected].id}`);
    else list.removeAttribute('aria-activedescendant');
}

function safeImage(url) {
    return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null;
}

function row(extract, index) {
    const tags = sync.library.tagsOf(extract.id);
    const subtitle = listSubtitle(extract);
    const image = safeImage(extract.previewImageURL);
    const node = el('div', {
        id: `row-${extract.id}`,
        class: `row${extract.isRead ? ' read' : ''}${tags.length ? ' tagged' : ''}`,
        role: 'option',
        'aria-selected': extract.id === state.selected ? 'true' : 'false',
        'aria-posinset': index + 1,
        'aria-setsize': state.shown.length,
        style: `top:${index * rowHeight}px`,
        onclick: () => select(extract.id, true),
    },
    el('span', { class: 'dot', 'aria-label': extract.isRead ? null : 'Unread', role: extract.isRead ? null : 'img' }),
    el('div', { class: 'text' },
        el('p', { class: 'title', text: rowTitle(extract) }),
        subtitle || isLikelyPreview(extract)
            ? el('p', { class: 'subtitle' }, subtitle ?? '', isLikelyPreview(extract) ? el('span', { class: 'lock', text: ' · Preview', title: 'Paywalled: probably only a preview' }) : null)
            : null,
        extract.excerpt ? el('p', { class: 'excerpt', text: extract.excerpt }) : null,
        tags.length ? el('div', { class: 'tags' }, ...tags.map((t) => el('span', { class: 'chip', text: t.name }))) : null,
    ),
    image ? el('img', { class: 'thumb', src: image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', decoding: 'async', onerror: (e) => e.target.remove() }) : el('span'),
    );
    return node;
}

// Clicking about in a window that's already in front doesn't focus it, so opening an article
// also looks for changes, at most this often.
const LOOK_SECONDS = 15;
let lastLooked = 0;

function lookForChanges() {
    if (!sync.complete || Date.now() - lastLooked < LOOK_SECONDS * 1000) return;
    lastLooked = Date.now();
    sync.refresh().catch(() => {});
}

function select(id, open = false) {
    if (id !== state.selected) { persistProgress(); closeHighlightBox(); }
    lookForChanges();
    state.selected = id;
    drawRows();
    renderReader();
    if (open) setPane('reader');
}

function move(by) {
    if (state.shown.length === 0) return;
    const index = state.shown.findIndex((e) => e.id === state.selected);
    const next = index < 0 ? (by > 0 ? 0 : state.shown.length - 1) : Math.min(state.shown.length - 1, Math.max(0, index + by));
    select(state.shown[next].id);
    const list = $('list');
    const top = next * rowHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + rowHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + rowHeight - list.clientHeight;
}

// The reader: the article's text through the Safari reader's renderer, the app's details above
// it, highlights painted on it, opened where it was left.

let readerFor = null;

function formatDate(ms) {
    return ms ? new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : null;
}

function summary(extract) {
    const points = (extract.keyPoints ?? '').split('\n').map((s) => s.trim().replace(/^[-•*]\s*/, '')).filter(Boolean);
    if (!extract.summary && points.length === 0) return null;
    return el('section', { class: 've-summary', 'aria-label': 'Summary' },
        el('h2', { text: 'Summary' }),
        extract.summary ? el('p', { text: extract.summary }) : null,
        points.length ? el('ul', {}, ...points.map((p) => el('li', { text: p }))) : null,
    );
}

function openOriginal(extract) {
    if (extract.file) {
        const button = el('button', { type: 'button', class: 've-open', text: 'Open Original' });
        button.addEventListener('click', async () => {
            button.disabled = true;
            button.textContent = 'Downloading…';
            try {
                const file = await sync.file(extract);
                if (!file) throw new Error("The file isn't in iCloud.");
                const url = URL.createObjectURL(file.blob);
                const link = el('a', { href: url, download: file.name });
                document.body.append(link);
                link.click();
                link.remove();
                setTimeout(() => URL.revokeObjectURL(url), 60000);
                button.textContent = 'Open Original';
            } catch (error) {
                button.textContent = `Couldn't Download: ${error.message}`;
            } finally {
                button.disabled = false;
            }
        });
        return button;
    }
    const link = safeImage(extract.url);
    return link ? el('a', { class: 've-open', href: link, target: '_blank', rel: 'noopener noreferrer', text: 'Open Original' }) : null;
}

/// The extract's tags, each with a button to take it off, and a field to add one: an existing
/// tag (suggested as you type) or a new one. Redrawn on its own when tags change, without
/// redrawing the article.
function tagEditor(extract) {
    const box = el('div', { class: 've-tags', id: 'tag-editor' });
    fillTagEditor(box, extract.id);
    return box;
}

function fillTagEditor(box, extractID) {
    const tags = sync.library.tagsOf(extractID);
    const chipsList = tags.map((t) => el('span', { class: 'chip chip-removable' },
        t.name,
        el('button', {
            type: 'button', class: 'chip-remove', 'aria-label': `Remove ${t.name}`, text: '×',
            onclick: async (event) => {
                event.currentTarget.disabled = true;
                try {
                    await sync.removeTag(sync.library.get(extractID), t.id);
                } catch (error) {
                    syncStatus(`Couldn't remove ${t.name}: ${error.code || error.message}`, true);
                }
            },
        })));
    const listID = 'tag-names';
    const input = el('input', {
        type: 'text', class: 'tag-input', placeholder: 'Add Tag', 'aria-label': 'Add a tag',
        list: listID, autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'done',
    });
    const names = el('datalist', { id: listID }, ...sync.library.allTags()
        .filter((t) => !tags.some((own) => own.id === t.id))
        .map((t) => el('option', { value: t.name })));
    input.addEventListener('keydown', async (event) => {
        if (event.key === 'Escape') { input.value = ''; input.blur(); return; }
        if (event.key !== 'Enter') return;
        event.preventDefault();
        const name = input.value.trim();
        if (!name) return;
        input.value = '';
        try {
            await sync.addTag(sync.library.get(extractID), name);
            $('tag-editor')?.querySelector('.tag-input')?.focus();
        } catch (error) {
            syncStatus(`Couldn't add ${name}: ${error.code || error.message}`, true);
        }
    });
    box.replaceChildren(...chipsList, input, names);
}

/// Read and Unread, as the app's toolbar has them.
function readButton(extract) {
    const button = el('button', { type: 'button', class: 've-action', id: 'read-button', title: 'Shift-Command-U' });
    const label = (isRead) => { button.textContent = isRead ? 'Mark as Unread' : 'Mark as Read'; };
    label(extract.isRead);
    button.addEventListener('click', () => toggleRead(extract.id));
    return button;
}

async function toggleRead(id) {
    const extract = sync.library.get(id);
    if (!extract || extract.kind !== 'extract') return;
    try {
        await sync.setRead(extract, !extract.isRead);
    } catch (error) {
        syncStatus(`Couldn't mark it ${extract.isRead ? 'unread' : 'read'}: ${error.code || error.message}`, true);
    }
}

/// The article's top: the renderer's header, with tags, the summary and the actions under it.
function withDetails(article, extract) {
    const header = article.querySelector('.ve-header');
    const actions = el('div', { class: 've-actions' }, readButton(extract), openOriginal(extract));
    const after = [tagEditor(extract), summary(extract), actions].filter(Boolean);
    header.append(...after);
    return article;
}

// Reading position: kept as the reader scrolls, saved when the article is left or the page
// is put away, as the app saves it on leaving the reader and on going to the background.
let reading = null;

function noteScroll() {
    if (!reading || reading.restoring) return;
    const body = $('reader-body');
    reading.progress = Reader.progressAt(body.scrollTop, body.scrollHeight, body.clientHeight);
}

function persistProgress() {
    if (!reading) return;
    const { id, progress } = reading;
    const extract = sync.library.get(id);
    if (!extract || extract.kind !== 'extract' || !Reader.hasMoved(extract.progress, progress)) return;
    sync.setProgress(extract, progress).catch((error) => {
        syncStatus(`Couldn't save where you were: ${error.code || error.message}`, true);
    });
}

async function renderReader() {
    const extract = state.selected ? sync.library.get(state.selected) : null;
    const body = $('reader-body');
    $('reader-options').hidden = !extract || extract.kind !== 'extract';
    if (!extract || extract.kind !== 'extract') {
        readerFor = null;
        reading = null;
        body.replaceChildren(el('p', { class: 'empty', text: 'No Extract Selected' }));
        return;
    }
    // A change elsewhere in the library redraws the list, not an article already open.
    if (readerFor && readerFor.id === extract.id) {
        // Tags are their own records: the editor follows them, focus and all, unless typing.
        const editor = $('tag-editor');
        const typing = editor?.contains(document.activeElement) && document.activeElement.value;
        if (editor && !typing) {
            const hadFocus = editor.contains(document.activeElement);
            fillTagEditor(editor, extract.id);
            if (hadFocus) editor.querySelector('.tag-input')?.focus();
        }
        const button = $('read-button');
        if (button) button.textContent = extract.isRead ? 'Mark as Unread' : 'Mark as Read';
        paintAgain(extract);
        if (readerFor.tag === extract.tag || readerFor.sameText?.(extract)) return;
    }
    // A change to read state or position alone gives the record a new tag, but the same text.
    const opened = extract;
    const unchanged = new Set(['isRead', 'progress', 'tag', 'partial']);
    readerFor = { id: extract.id, tag: extract.tag, sameText: (now) => Object.keys(now).every((k) => unchanged.has(k) || now[k] === opened[k]) };
    reading = { id: extract.id, progress: extract.progress ?? 0, restoring: true };
    const shown = () => readerFor?.id === extract.id;

    body.replaceChildren(withDetails(Reader.render(extract, '', {}), extract), el('p', { class: 'empty', text: 'Loading…' }));
    body.scrollTop = 0;
    let markdown = null;
    let highlights = [];
    try {
        [markdown, highlights] = await Promise.all([sync.body(extract), sync.highlightsOf(extract)]);
    } catch (error) {
        if (!shown()) return;
        const text = isTransient(error)
            ? "This extract hasn't been opened in this browser before, so its text isn't here offline."
            : `The text couldn't be loaded: ${error.code || error.message}`;
        body.lastChild.replaceWith(el('p', { class: 'empty', text }));
        readerFor = null;
        return;
    }
    if (!shown()) return;
    const article = withDetails(Reader.render(extract, markdown ?? extract.excerpt ?? ''), extract);
    readerFor.hasText = markdown != null;
    drawHighlights(article, highlights);
    if (markdown == null) {
        article.append(el('p', { class: 'empty', text: extract.importSource ? "This link hasn't been extracted yet. Vanilla will do it next time it's open." : 'No text was kept for this extract.' }));
    }
    body.replaceChildren(article);
    requestAnimationFrame(() => {
        if (!shown()) return;
        body.scrollTop = Reader.scrollTopFor(extract.progress, body.scrollHeight, body.clientHeight);
        // The scroll that restoring makes isn't the reader's own.
        requestAnimationFrame(() => { if (reading?.id === extract.id) reading.restoring = false; });
    });
}

// Highlights: select text for Highlight and Add Note, as the app's edit menu has them; click one
// for its note and Remove. The note is saved when its box closes, as the app's sheet does.

const highlightsKey = (list) => JSON.stringify(list.map((h) => [h.id, h.quote, h.prefix, h.suffix, h.note, h.color]));

function drawHighlights(article, highlights) {
    const body = article.querySelector('.ve-body');
    Reader.unpaintHighlights(body);
    article.querySelector('.ve-missing')?.remove();
    const missing = Reader.paintHighlights(body, highlights);
    if (missing.length > 0) article.append(Reader.missingList(document, missing));
    readerFor.highlights = highlightsKey(highlights);
}

/// Draws an open article's highlights again where they changed, here or elsewhere.
function paintAgain(extract) {
    if (readerFor.highlights == null) return;
    const highlights = sync.library.highlightsOf(extract.id);
    if (highlightsKey(highlights) === readerFor.highlights) return;
    const article = $('reader-body').querySelector('.ve-article');
    if (article) drawHighlights(article, highlights);
}

let highlightBox = null;

/// Closes the box, saving the note if it was showing one.
function closeHighlightBox() {
    const box = highlightBox;
    highlightBox = null;
    if (!box) return;
    box.node.remove();
    box.save?.();
    box.closed?.();
}

/// `within` is where it goes: the reader for what's about the article, so it takes the reader's
/// theme; the page for the rest.
function showHighlightBox(rect, node, save, within = document.body) {
    closeHighlightBox();
    highlightBox = { node, save };
    within.append(node);
    const { width, height } = node.getBoundingClientRect();
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - width / 2), innerWidth - width - 8);
    const below = rect.bottom + 8;
    const top = below + height > innerHeight - 8 ? Math.max(8, rect.top - height - 8) : below;
    node.style.left = `${left}px`;
    node.style.top = `${top}px`;
}

/// The selection as an anchor, where it's in the open article's own text.
function selectedAnchor() {
    const selection = getSelection();
    const body = $('reader-body').querySelector('.ve-body');
    if (!body || !readerFor?.hasText || !selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    // As in the app, one that reaches outside the text (its title, say) can't be highlighted.
    if (!body.contains(range.startContainer) || !body.contains(range.endContainer)) return null;
    const anchor = anchorFor(range, body);
    return anchor ? { anchor, rect: range.getBoundingClientRect() } : null;
}

function offerHighlight() {
    if (highlightBox?.save) return;
    const found = selectedAnchor();
    if (!found) { closeHighlightBox(); return; }
    const id = readerFor.id;
    const add = async (withNote) => {
        closeHighlightBox();
        getSelection().removeAllRanges();
        try {
            const extract = sync.library.get(id);
            if (!extract) return;
            const highlight = await sync.addHighlight(extract, found.anchor);
            if (withNote && readerFor?.id === id) editHighlight(highlight.id, true);
        } catch (error) {
            syncStatus(`Couldn't highlight that: ${error.code || error.message}`, true);
        }
    };
    const box = el('div', { class: 'highlight-box highlight-menu', role: 'toolbar', 'aria-label': 'Selection' },
        el('button', { type: 'button', text: 'Highlight', onclick: () => add(false) }),
        el('button', { type: 'button', text: 'Add Note', onclick: () => add(true) }));
    // A press here would otherwise clear the selection first.
    box.addEventListener('mousedown', (event) => event.preventDefault());
    showHighlightBox(found.rect, box, null, $('reader'));
}

function editHighlight(id, focus = false) {
    const highlight = sync.library.get(id);
    const at = $('reader-body').querySelector(`[data-highlight="${CSS.escape(id)}"]`);
    if (!highlight || !at) return;
    const field = el('textarea', { class: 'highlight-note', rows: '4', placeholder: 'Note', 'aria-label': 'Note' });
    field.value = highlight.note ?? '';
    const save = () => {
        const now = sync.library.get(id);
        // Only what was typed here: a note changed elsewhere while the box was open is left.
        if (!now || field.value.trim() === (highlight.note ?? '')) return;
        const typed = field.value;
        sync.setNote(now, typed).catch((error) => syncStatus(`Couldn't save the note: ${error.code || error.message}`, true));
    };
    const remove = async () => {
        highlightBox.save = null;
        closeHighlightBox();
        try {
            const now = sync.library.get(id);
            if (now) await sync.removeHighlight(now);
        } catch (error) {
            syncStatus(`Couldn't remove the highlight: ${error.code || error.message}`, true);
        }
    };
    const box = el('div', { class: 'highlight-box', role: 'dialog', 'aria-label': 'Highlight' }, field,
        el('div', { class: 'highlight-buttons' },
            el('button', { type: 'button', class: 'highlight-remove', text: 'Remove Highlight', onclick: remove }),
            el('button', { type: 'button', text: 'Done', onclick: closeHighlightBox })));
    box.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') { event.stopPropagation(); closeHighlightBox(); $('list').focus(); }
    });
    showHighlightBox(at.getBoundingClientRect(), box, save, $('reader'));
    if (focus || !highlight.note) field.focus();
}

// Reader Options: theme, typeface and size, as the app's menu. Choosing leaves it open, so a few
// can be tried in a row with the article changing behind it.

let readerStyle = readStyle(null);

function applyReaderStyle(style) {
    readerStyle = style;
    const reader = $('reader');
    const { properties, scheme } = styleProperties(style);
    for (const name of STYLE_PROPERTIES) reader.style.removeProperty(name);
    for (const [name, value] of Object.entries(properties)) reader.style.setProperty(name, value);
    reader.style.colorScheme = scheme ?? '';
}

function setReaderStyle(change) {
    const article = $('reader-body');
    // Where the reader was, as a share of the article, so a new size keeps the place.
    const at = article.scrollHeight > article.clientHeight ? article.scrollTop / (article.scrollHeight - article.clientHeight) : 0;
    applyReaderStyle({ ...readerStyle, ...change });
    remember('readerStyle', readerStyle);
    if (at > 0) article.scrollTop = at * (article.scrollHeight - article.clientHeight);
    fillReaderOptions();
}

function fillReaderOptions() {
    const menu = $('reader-options-menu');
    if (!menu) return;
    const focused = document.activeElement?.dataset?.key;
    const choice = (key, name, checked, onclick, extra = null) => el('button', {
        type: 'button', 'aria-pressed': checked ? 'true' : 'false', 'data-key': key, onclick,
    }, el('span', { class: 'check', text: checked ? '✓' : '', 'aria-hidden': 'true' }), extra, el('span', { text: name }));
    const swatch = (theme) => el('span', {
        class: 'swatch', 'aria-hidden': 'true',
        style: `background: ${theme.colors ? theme.colors.background : 'linear-gradient(135deg, #F4ECD8 50%, #1E1A16 50%)'}`,
    });
    const percent = `${Math.round(readerStyle.scale * 100)}%`;
    menu.replaceChildren(
        el('h2', { text: 'Theme', id: 'reader-theme-label' }),
        el('div', { role: 'group', 'aria-labelledby': 'reader-theme-label' },
            ...THEMES.map((t) => choice(`theme-${t.id}`, t.name, readerStyle.theme === t.id, () => setReaderStyle({ theme: t.id }), swatch(t)))),
        el('h2', { text: 'Font', id: 'reader-font-label' }),
        el('div', { role: 'group', 'aria-labelledby': 'reader-font-label' },
            ...FONTS.map((f) => {
                const row = choice(`font-${f.id}`, f.name, readerStyle.font === f.id, () => setReaderStyle({ font: f.id }));
                row.lastChild.style.fontFamily = f.stack;
                return row;
            })),
        el('div', { class: 'size' },
            el('span', { text: `Size · ${percent}`, id: 'reader-size-label' }),
            el('button', { type: 'button', text: 'A−', 'aria-label': 'Smaller', 'data-key': 'smaller', 'aria-describedby': 'reader-size-label',
                disabled: readerStyle.scale <= SCALES[0], onclick: () => setReaderStyle({ scale: stepScale(readerStyle.scale, -1) }) }),
            el('button', { type: 'button', text: 'A+', 'aria-label': 'Larger', 'data-key': 'larger', 'aria-describedby': 'reader-size-label',
                disabled: readerStyle.scale >= SCALES[SCALES.length - 1], onclick: () => setReaderStyle({ scale: stepScale(readerStyle.scale, 1) }) })),
        el('button', { type: 'button', class: 'reset', text: 'Reset to Defaults', 'data-key': 'reset', disabled: isStandard(readerStyle),
            onclick: () => setReaderStyle(readStyle(null)) }),
    );
    // Redrawn on each choice: focus stays on what was chosen, or the first choice if it's gone.
    const again = focused && menu.querySelector(`[data-key="${focused}"]:not(:disabled)`);
    (again || (focused ? menu.querySelector('[aria-pressed="true"]') : null))?.focus();
}

function toggleReaderOptions() {
    const button = $('reader-options');
    if (highlightBox?.node.id === 'reader-options-menu') { closeHighlightBox(); button.focus(); return; }
    const menu = el('div', { id: 'reader-options-menu', class: 'highlight-box style-menu', role: 'dialog', 'aria-label': 'Reader Options' });
    // On the page, not the menu: Safari doesn't focus a button that's clicked, so after choosing
    // something the key goes to the page, and Escape should still close it.
    const onEscape = (event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        closeHighlightBox();
        button.focus();
    };
    document.addEventListener('keydown', onEscape, true);
    showHighlightBox(button.getBoundingClientRect(), menu, () => {});
    highlightBox.closed = () => {
        document.removeEventListener('keydown', onEscape, true);
        button.setAttribute('aria-expanded', 'false');
    };
    button.setAttribute('aria-expanded', 'true');
    fillReaderOptions();
    // Placed again now it has its height.
    showPlaced(menu, button.getBoundingClientRect());
    menu.querySelector('[aria-pressed="true"]')?.focus();
}

function showPlaced(node, rect) {
    const { width, height } = node.getBoundingClientRect();
    const left = Math.min(Math.max(8, rect.right - width), innerWidth - width - 8);
    const top = Math.min(rect.bottom + 6, Math.max(8, innerHeight - height - 8));
    node.style.left = `${left}px`;
    node.style.top = `${top}px`;
}

// Save Link: an address typed or pasted, saved for the app to extract when it's next open.
function showSaveLink() {
    const problem = el('p', { class: 'save-link-problem', role: 'alert' });
    const field = el('input', { type: 'url', class: 'save-link-field', placeholder: 'https://', 'aria-label': 'Address', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'done' });
    const button = el('button', { type: 'submit', text: 'Save Link' });
    const form = el('form', { novalidate: true }, field, problem, el('div', { class: 'highlight-buttons' },
        el('button', { type: 'button', text: 'Cancel', onclick: closeHighlightBox }), button));
    const box = el('div', { class: 'highlight-box', role: 'dialog', 'aria-label': 'Save Link' }, form);
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        problem.textContent = '';
        button.disabled = true;
        try {
            const { extract, isNew } = await sync.saveLink(field.value);
            if (highlightBox?.node === box) closeHighlightBox();
            // Where it shows, whatever was being listed.
            state.query = '';
            $('search').value = '';
            chooseFilter({ kind: 'all' });
            select(extract.id, true);
            const index = state.shown.findIndex((e) => e.id === extract.id);
            if (index >= 0) $('list').scrollTop = index * rowHeight;
            syncStatus(isNew ? 'Link saved. Vanilla extracts it when the app is next open.' : 'Already saved.');
        } catch (error) {
            problem.textContent = error.message || error.code;
            button.disabled = false;
        }
    });
    box.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); closeHighlightBox(); $('save-link').focus(); } });
    showHighlightBox($('save-link').getBoundingClientRect(), box, () => {});
    field.focus();
}

function bindHighlights() {
    const reader = $('reader-body');
    let pressed = false;
    document.addEventListener('pointerdown', (event) => {
        pressed = true;
        if (highlightBox && !highlightBox.node.contains(event.target)) closeHighlightBox();
    });
    document.addEventListener('pointerup', () => { pressed = false; setTimeout(offerHighlight); });
    document.addEventListener('pointercancel', () => { pressed = false; });
    // Selecting by keyboard, or a phone's handles, which press nothing.
    let timer = null;
    document.addEventListener('selectionchange', () => {
        clearTimeout(timer);
        timer = setTimeout(() => { if (!pressed) offerHighlight(); }, 250);
    });
    const open = (event) => {
        const on = event.target.closest?.('[data-highlight]');
        if (!on || event.target.closest('a')) return false;
        if (!(getSelection()?.isCollapsed ?? true)) return false;
        editHighlight(on.dataset.highlight);
        return true;
    };
    reader.addEventListener('click', open);
    reader.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && open(event)) { event.preventDefault(); event.stopPropagation(); }
    });
    reader.addEventListener('scroll', () => { if (highlightBox && !highlightBox.save) closeHighlightBox(); }, { passive: true });
}

// Events ---------------------------------------------------------------------------------------

function bindEvents() {
    bindHighlights();
    $('save-link').addEventListener('click', showSaveLink);
    $('list').addEventListener('scroll', () => requestAnimationFrame(drawRows), { passive: true });
    window.addEventListener('resize', () => requestAnimationFrame(drawRows));
    $('search').addEventListener('input', (event) => {
        state.query = event.target.value;
        $('list').scrollTop = 0;
        render();
    });
    $('show-filters').addEventListener('click', () => setPane(document.body.dataset.pane === 'filters' ? 'list' : 'filters'));
    $('show-sidebar').addEventListener('click', () => setSidebar(true));
    $('hide-sidebar').addEventListener('click', () => setSidebar(false));
    // Over the list, a press outside it or Escape puts it away, as on an iPad.
    const overAndShown = () => sidebarIsOver() && document.body.dataset.sidebar === 'shown';
    document.addEventListener('pointerdown', (event) => {
        if (overAndShown() && !$('filters').contains(event.target) && !$('show-sidebar').contains(event.target)) setSidebar(false);
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && overAndShown()) { event.stopPropagation(); setSidebar(false); $('show-sidebar').focus(); }
    }, true);
    // Its own press doesn't count as one outside the menu, so pressing it again closes it.
    $('reader-options').addEventListener('pointerdown', (event) => event.stopPropagation());
    $('reader-options').addEventListener('click', toggleReaderOptions);
    $('back-to-list').addEventListener('click', () => { persistProgress(); setPane('list'); });
    $('reader-body').addEventListener('scroll', noteScroll, { passive: true });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persistProgress(); });
    window.addEventListener('pagehide', () => { persistProgress(); closeHighlightBox(); });
    document.addEventListener('keydown', onKey);
}

function onKey(event) {
    const inField = event.target.matches?.('input, textarea, [contenteditable]');
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'u') {
        event.preventDefault();
        if (state.selected) toggleRead(state.selected);
        return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        setPane('list');
        $('search').focus();
        $('search').select();
        return;
    }
    if (inField) {
        if (event.key === 'Escape' && event.target.id === 'search') {
            event.target.value = '';
            state.query = '';
            render();
            $('list').focus();
        } else if (event.key === 'ArrowDown' && event.target.id === 'search') {
            event.preventDefault();
            $('list').focus();
            move(1);
        }
        return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    // The list's keys are the list's, or the page's when nothing has them: on a button or a link
    // Return presses it, and in the reader the arrows scroll.
    const forList = event.target === $('list') || event.target === document.body;
    if (!forList && event.key !== 'Escape') return;
    switch (event.key) {
        case 'ArrowDown': event.preventDefault(); move(1); break;
        case 'ArrowUp': event.preventDefault(); move(-1); break;
        case 'Enter': if (state.selected) { event.preventDefault(); setPane('reader'); } break;
        case 'Escape': if (document.body.dataset.pane === 'reader') { persistProgress(); setPane('list'); } break;
    }
}

main();
