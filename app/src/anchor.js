// Highlights' anchors (WEB_PLAN.md, step 5). The app finds a highlight by its quote and the text
// around it, matched exactly in the text its reader lays out (`HighlightAnchor`,
// `MarkdownBlock.readerText`): so what's made here must be that text, list markers, tabs and line
// separators included, not the browser's. `appText` rebuilds it from the rendered article.

const CONTEXT = 32;
const LEAVES = 'p, li, h1, h2, h3, h4, h5, h6, pre, th, td';
const BULLETS = ['•', '◦', '▪︎'];
const isSpace = (s) => /^\s*$/.test(s);

function markerOf(li) {
    const list = li.parentElement;
    if (list.nodeName === 'OL') return `${(list.start || 1) + [...list.children].indexOf(li)}.`;
    let depth = 0;
    for (let at = list; at; at = at.parentElement?.closest('ul, ol')) depth++;
    return BULLETS[(depth - 1) % BULLETS.length];
}

/// The article body's text as the app has it: `{ blocks, text, at }`, with each block's text, the
/// blocks joined by newlines, and for each UTF-16 unit of that the text node and offset it's
/// drawn at (null for what isn't drawn as text: markers, separators, pictures).
export function appText(body) {
    const blocks = [];
    let current = null;
    const marked = new Set();
    let box = '';

    const add = (text, node = null, offset = 0) => {
        for (let i = 0; i < text.length; i++) {
            current.text += text[i];
            current.at.push(node ? { node, offset: offset + i } : null);
        }
    };
    const finish = () => {
        // A block of nothing but white space isn't one, as in `appendText`.
        if (current && (current.keep || !isSpace(current.text.slice(current.lead)))) {
            blocks.push(current);
        }
        current = null;
    };
    /// A paragraph's end, whose trailing spaces Markdown drops (the renderer keeps them).
    const finishLeaf = (leaf) => {
        if (current && leaf.nodeName !== 'PRE') {
            while (current.text.length > current.lead && /[ \t]$/.test(current.text)) {
                current.text = current.text.slice(0, -1);
                current.at.pop();
            }
        }
        finish();
    };
    const literal = (text) => { finish(); current = { text: '', at: [], lead: 0, keep: true }; add(text); finish(); };
    const begin = (leaf) => {
        finish();
        current = { text: '', at: [], lead: 0, leaf };
        // An item's marker is on its first paragraph alone, even one that turns out to be a picture.
        const li = leaf.closest('li');
        if (li && body.contains(li) && !marked.has(li)) {
            marked.add(li);
            add(`${markerOf(li)}\t`);
            current.lead = current.text.length;
            add(box);
            box = '';
        }
    };
    const inline = (node, leaf) => {
        for (const child of node.childNodes) {
            if (child.nodeType === 3) {
                const value = child.nodeValue;
                // A task's box is the renderer's; the app has the Markdown's brackets.
                if (leaf.classList.contains('ve-task') && child === leaf.firstChild) {
                    box = value.startsWith('☑') ? '[x] ' : '[ ] ';
                    continue;
                }
                if (!current) begin(leaf);
                for (let i = 0; i < value.length; i++) {
                    const c = value[i];
                    if (c === '\n') add(leaf.nodeName === 'PRE' ? '\u2028' : ' ', child, i);
                    else add(c, child, i);
                }
            } else if (child.nodeName === 'BR') {
                if (!current) begin(leaf);
                add('\u2028');
            } else if (child.nodeName === 'IMG') {
                // The marker waits for the paragraph's first text, as `appendText` leaves it.
                const waiting = current ? isSpace(current.text.slice(current.lead)) && current.lead > 0 : false;
                literal('\uFFFC');
                if (waiting) marked.delete(leaf.closest('li'));
            } else if (isBlock(child)) {
                finishLeaf(leaf);
                block(child);
            } else {
                inline(child, leaf);
            }
        }
    };
    const isBlock = (n) => /^(P|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|HR|FIGURE|TABLE|DIV|ASIDE|SECTION)$/.test(n.nodeName);
    const table = (element) => {
        finish();
        current = { text: '', at: [], lead: 0, keep: true };
        const rows = [...element.querySelectorAll('tr')];
        const columns = Math.max(0, ...rows.map((row) => row.cells.length));
        rows.forEach((row, r) => {
            if (r > 0) add('\n');
            for (let c = 0; c < columns; c++) {
                add('\t');
                if (row.cells[c]) cell(row.cells[c]);
            }
        });
        finish();
    };
    const cell = (node) => {
        for (const child of node.childNodes) {
            if (child.nodeType === 3) {
                for (let i = 0; i < child.nodeValue.length; i++) {
                    const c = child.nodeValue[i];
                    add(c === '\n' || c === '\t' ? ' ' : c, child, i);
                }
            } else if (child.nodeName === 'BR') add('\u2028');
            else if (child.nodeName === 'IMG') add(child.alt);
            else cell(child);
        }
    };
    const block = (node) => {
        if (node.classList.contains('ve-note') || node.classList.contains('ve-missing')) return;
        if (node.dataset.appPicture != null || node.nodeName === 'FIGURE') {
            const li = node.closest('li');
            if (li) marked.add(li);
            literal('\uFFFC');
            return;
        }
        if (node.nodeName === 'HR') { literal('⸻'); return; }
        if (node.nodeName === 'TABLE') { table(node); return; }
        if (node.matches(LEAVES)) { inline(node, node); finishLeaf(node); return; }
        for (const child of [...node.children]) block(child);
    };
    for (const child of [...body.children]) block(child);
    finish();

    let text = '';
    const at = [];
    blocks.forEach((b, i) => {
        if (i > 0) { text += '\n'; at.push(null); }
        text += b.text;
        for (const point of b.at) at.push(point);
    });
    return { blocks: blocks.map((b) => b.text), text, at };
}

/// The anchor for a selection (a DOM `Range`) in the article's body, as `HighlightAnchor.make`
/// makes it, or null where it holds none of the body's text. White space at its ends is left out.
export function anchorFor(range, body) {
    const { blocks, text, at } = appText(body);
    const inside = ({ node, offset }) => range.comparePoint(node, offset) >= 0 && range.comparePoint(node, offset + 1) <= 0;
    let start = at.findIndex((point) => point && inside(point));
    if (start < 0) return null;
    let end = at.findLastIndex((point) => point && inside(point)) + 1;
    while (start < end && isSpace(text[start])) start++;
    while (end > start && isSpace(text[end - 1])) end--;
    if (start >= end) return null;
    let blockIndex = 0;
    let from = 0;
    while (blockIndex < blocks.length - 1 && start > from + blocks[blockIndex].length) from += blocks[blockIndex++].length + 1;
    return {
        blockIndex, offset: start - from,
        quote: text.slice(start, end),
        prefix: text.slice(Math.max(0, start - CONTEXT), start),
        suffix: text.slice(end, end + CONTEXT),
    };
}

/// Where a highlight is in the app's text, as `HighlightAnchor.resolve` finds it: at its hint,
/// with the text around it (the nearest the hint), then alone where it occurs once. Or null.
export function resolve(highlight, { blocks, text }) {
    const { quote, prefix, suffix } = highlight;
    if (!quote) return null;
    const index = highlight.blockIndex ?? 0;
    const hint = index >= 0 && index < blocks.length
        ? blocks.slice(0, index).reduce((n, b) => n + b.length + 1, 0) + (highlight.offset ?? 0) : null;
    if (hint != null && hint >= 0 && text.startsWith(quote, hint)) return { start: hint, end: hint + quote.length };
    const every = (needle) => {
        const found = [];
        for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) found.push(i);
        return found;
    };
    for (const [lead, trail] of [[prefix ?? '', suffix ?? ''], [prefix ?? '', ''], ['', suffix ?? '']]) {
        if (!(lead + trail)) continue;
        const starts = every(lead + quote + trail).map((i) => i + lead.length);
        if (starts.length === 0) continue;
        const start = starts.reduce((a, b) => (Math.abs(b - (hint ?? 0)) < Math.abs(a - (hint ?? 0)) ? b : a));
        return { start, end: start + quote.length };
    }
    const alone = every(quote);
    return alone.length === 1 ? { start: alone[0], end: alone[0] + quote.length } : null;
}
