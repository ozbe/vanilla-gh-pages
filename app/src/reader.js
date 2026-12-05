// The reader (WEB_PLAN.md, step 4): an extract's Markdown made into an article by the Safari
// reader's renderer (`SafariExtension/Resources/Reader.js`, `VanillaExtract_Render`, with
// Marked), the app's details above it, and its highlights painted on the text.
//
// The renderer needs the globals `marked` and `VanillaExtract_Render`; `render` takes them from
// `scope` so tests can load them into jsdom.

import { appText, resolve } from './anchor.js';

/// A PDF figure or a book's picture: an address only the app can follow, so its caption or
/// description in italics instead, as Share › Markdown gives them (`PDFFigure.exportable`,
/// `EPUBPicture.exportable`).
export function withoutAppPictures(markdown) {
    return markdown
        .replace(/!\[((?:\\.|[^\]\\])*)\]\((vanillaextract:\/\/figure\/[^\s)]+)(?:\s+"[^"]*")?\)/g, (_, caption, url) => {
            const text = caption.trim();
            if (text) return `*${text}*`;
            const page = Number(/[?&]page=(\d+)/.exec(url)?.[1] ?? 0) + 1;
            return `*Figure on page ${page}*`;
        })
        .replace(/!\[((?:\\.|[^\]\\])*)\]\(vanillaextract:\/\/picture\/[^\s)]+(?:\s+"[^"]*")?\)/g, (_, description) => {
            const text = description.trim();
            return text ? `*${text}*` : '';
        });
}

const APP_PICTURE = /!\[(?:\\.|[^\]\\])*\]\(vanillaextract:\/\/(?:figure|picture)\/[^\s)]+(?:\s+"[^"]*")?\)/g;

/// The article for `extract` (as `records.js` decodes it) with `markdown` as its body.
export function render(extract, markdown, { scope = globalThis, document = scope.document, locale, timeZone } = {}) {
    const article = scope.VanillaExtract_Render({
        url: extract.url,
        title: extract.title,
        byline: extract.byline,
        siteName: extract.siteName,
        publishedTime: extract.publishedAt ? new Date(extract.publishedAt).toISOString() : null,
        // Its word count, not its text, is in the record: the renderer counts words to give the
        // reading time, so it's handed that many.
        textContent: extract.wordCount > 0 ? 'w '.repeat(extract.wordCount) : '',
        isAccessibleForFree: extract.isPaywalled ? false : null,
        content: withoutAppPictures(markdown ?? ''),
        lang: extract.language,
        dir: extract.isRightToLeft ? 'rtl' : null,
    }, { document, locale, timeZone });
    // A picture only the app can draw is a picture in the app's text, not its caption (`appText`).
    const stands = new Set([...(markdown ?? '').matchAll(APP_PICTURE)].map((m) => withoutAppPictures(m[0]).replace(/^\*|\*$/g, '')));
    for (const p of article.querySelectorAll('.ve-body p')) {
        if (stands.size && p.children.length === 1 && p.firstChild.nodeName === 'EM' && p.childNodes.length === 1 && stands.has(p.textContent)) p.dataset.appPicture = '';
    }
    // The page's own pictures, without telling their sites where they're read.
    for (const img of article.querySelectorAll('img')) img.referrerPolicy = 'no-referrer';
    for (const link of article.querySelectorAll('a[href]:not(.ve-in-page)')) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
    }
    return article;
}

// Highlights -------------------------------------------------------------------------------------

const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, figure, td, th, dt, dd, figcaption';

/// Text as compared: line separators as breaks, no object placeholders, every run of white space
/// one space. The app's text and the browser's differ in how blocks and lines are spaced.
export function normalize(text) {
    return (text ?? '').replace(/\u2028/g, '\n').replace(/\uFFFC/g, '').replace(/\s+/g, ' ');
}

/// The body's text, normalized, with each character's text node and offset. Blocks are parted by
/// a space that belongs to no node.
export function textMap(body) {
    const doc = body.ownerDocument;
    const walker = doc.createTreeWalker(body, 4 /* NodeFilter.SHOW_TEXT */);
    let text = '';
    const at = [];
    let lastBlock = null;
    let lastSpace = true;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const block = node.parentElement?.closest(BLOCKS) ?? null;
        if (block !== lastBlock && text.length > 0 && !lastSpace) {
            text += ' ';
            at.push(null);
            lastSpace = true;
        }
        lastBlock = block;
        const value = node.nodeValue;
        for (let i = 0; i < value.length; i++) {
            let c = value[i];
            if (c === '\uFFFC') continue;
            if (/\s/.test(c)) {
                if (lastSpace) continue;
                c = ' ';
            }
            text += c;
            at.push({ node, offset: i });
            lastSpace = c === ' ';
        }
    }
    return { text, at };
}

function occurrences(needle, haystack) {
    const found = [];
    if (!needle) return found;
    for (let i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) found.push(i);
    return found;
}

/// Where `highlight` is in `text` (normalized) as `{ start, end }`, or null where it can't be
/// found: with its prefix and suffix, with either, then alone where it occurs once, as
/// `HighlightAnchor.resolve`. The first match wins, since the app's position hint doesn't carry
/// over to the browser's text.
export function locate(highlight, text) {
    const quote = normalize(highlight.quote).trim();
    if (!quote) return null;
    // Context that starts or ends with white space keeps one space there, as the text does.
    const prefix = normalize(highlight.prefix).replace(/^ /, '');
    const suffix = normalize(highlight.suffix).replace(/ $/, '');
    const lead = prefix && !prefix.endsWith(' ') && /^\s/.test(highlight.quote ?? '') ? `${prefix} ` : prefix;
    const trail = suffix && !suffix.startsWith(' ') && /\s$/.test(highlight.quote ?? '') ? ` ${suffix}` : suffix;
    for (const [before, after] of [[lead, trail], [lead, ''], ['', trail]]) {
        if (!(before + after)) continue;
        const found = occurrences(before + quote + after, text);
        if (found.length > 0) return { start: found[0] + before.length, end: found[0] + before.length + quote.length };
    }
    const alone = occurrences(quote, text);
    return alone.length === 1 ? { start: alone[0], end: alone[0] + quote.length } : null;
}

/// Takes off what `paintHighlights` drew.
export function unpaintHighlights(body) {
    for (const note of body.querySelectorAll('.ve-note')) note.remove();
    for (const mark of [...body.querySelectorAll('mark.ve-highlight')]) mark.replaceWith(...mark.childNodes);
    body.normalize();
}

/// Wraps each highlight found in `body` in `<mark>`s (one for each text node it covers), with its
/// note after the block it ends in. Found as the app finds it, in the app's text, or failing that
/// by its words alone. Returns those that couldn't be found, for listing at the end.
export function paintHighlights(body, highlights) {
    const doc = body.ownerDocument;
    const missing = [];
    const app = appText(body);
    const web = textMap(body);
    // For each text node, the parts of it each highlight covers; highlights can overlap.
    const parts = new Map();
    const placed = [];
    for (const highlight of highlights) {
        const inApp = resolve(highlight, app);
        const inWeb = inApp ? null : locate(highlight, web.text);
        if (!inApp && !inWeb) { missing.push(highlight); continue; }
        const points = (inApp ? app.at.slice(inApp.start, inApp.end) : web.at.slice(inWeb.start, inWeb.end)).filter(Boolean);
        const own = new Map();
        for (const { node, offset } of points) {
            const part = own.get(node);
            if (part) part.end = offset + 1;
            else own.set(node, { start: offset, end: offset + 1, highlight });
        }
        for (const [node, part] of own) {
            if (!parts.has(node)) parts.set(node, []);
            parts.get(node).push(part);
        }
        if (points.length > 0) placed.push({ highlight, end: points.at(-1).node });
    }
    const noteAfter = placed.filter((p) => p.highlight.note)
        .map(({ highlight, end }) => ({ highlight, block: end.parentElement.closest(BLOCKS) ?? end.parentElement }));
    for (const [node, list] of parts) {
        const cuts = [...new Set(list.flatMap((p) => [p.start, p.end]))].sort((x, y) => y - x);
        let rest = node.nodeValue.length;
        for (const cut of cuts) {
            const piece = cut < rest ? node.splitText(cut) : null;
            const on = piece ? list.filter((p) => p.start <= cut && p.end >= rest) : [];
            let inner = piece;
            for (const { highlight } of on) {
                const mark = doc.createElement('mark');
                mark.className = `ve-highlight ve-highlight-${/^[a-z]+$/.test(highlight.color) ? highlight.color : 'yellow'}`;
                mark.dataset.highlight = highlight.id;
                if (highlight.note) mark.title = highlight.note;
                inner.replaceWith(mark);
                mark.append(inner);
                inner = mark;
            }
            rest = cut;
        }
    }
    const seen = new Set();
    for (const mark of body.querySelectorAll('mark.ve-highlight')) {
        if (seen.has(mark.dataset.highlight)) continue;
        seen.add(mark.dataset.highlight);
        mark.tabIndex = 0;
        mark.setAttribute('role', 'button');
        mark.setAttribute('aria-label', `Highlight: ${mark.textContent}`);
    }
    for (const { highlight, block } of noteAfter.reverse()) {
        const note = doc.createElement('aside');
        note.className = 've-note';
        note.dataset.highlight = highlight.id;
        note.textContent = highlight.note;
        // Inside a cell or an item, whose parent takes nothing else.
        if (/^(LI|TD|TH)$/.test(block.nodeName)) block.append(note);
        else block.after(note);
    }
    return missing;
}

/// Highlights the text no longer holds, listed with their notes, as the app keeps them.
export function missingList(doc, highlights) {
    const section = doc.createElement('section');
    section.className = 've-missing';
    const heading = doc.createElement('h2');
    heading.textContent = highlights.length === 1 ? 'A Highlight Not in the Text' : 'Highlights Not in the Text';
    section.append(heading);
    for (const highlight of highlights) {
        const quote = doc.createElement('blockquote');
        const mark = doc.createElement('mark');
        mark.className = 've-highlight ve-highlight-yellow';
        mark.textContent = normalize(highlight.quote).trim();
        quote.append(mark);
        quote.dataset.highlight = highlight.id;
        quote.tabIndex = 0;
        quote.setAttribute('role', 'button');
        section.append(quote);
        if (highlight.note) {
            const note = doc.createElement('aside');
            note.className = 've-note';
            note.textContent = highlight.note;
            section.append(note);
        }
    }
    return section;
}

/// The scroll position `progress` (0 to 1 of the distance that can be scrolled) stands for, as
/// the app keeps it (`ExtractTextView`).
export function scrollTopFor(progress, scrollHeight, clientHeight) {
    const max = Math.max(0, scrollHeight - clientHeight);
    return Math.round(Math.min(Math.max(progress || 0, 0), 1) * max);
}

/// How far through the text a scroll position is, 0 to 1, as `scrollTopFor` reads it back.
export function progressAt(scrollTop, scrollHeight, clientHeight) {
    const max = scrollHeight - clientHeight;
    return max > 0 ? Math.min(Math.max(scrollTop / max, 0), 1) : 0;
}

/// Whether a position is worth saving over the one kept: the app saves any change, but the
/// browser's lines don't fall where the app's do, so the same place can read a little
/// differently after it's restored here.
export function hasMoved(kept, now) {
    return Math.abs((kept ?? 0) - now) >= 0.005;
}
