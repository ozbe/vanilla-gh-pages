// The Safari reader's text (SAFARI_READER_PLAN.md step 2): an extract from `Extract.js` made into
// an <article> that reads like the app's reader. It shows the title, then the byline and the
// "site · date · N min read" line `ReaderHeader` makes, then the Markdown `MarkdownBlock` reads:
// headings, paragraphs, lists, quotes, code, rules, images and tables.
//
// The Markdown comes from the page, so it is only ever text here. `marked` (Marked.js) splits it into
// tokens, and each token becomes elements made one by one. Nothing is set as markup: raw HTML in the
// Markdown is left out, and a link or image keeps its address only when that is http or https.
//
// Needs `marked` (Marked.js) loaded first. Plain functions, no modules, like Extract.js, so the
// popup can inject it with `scripting.executeScript` and Node's tests can load it into jsdom.

(function () {
    var VanillaExtract_ReaderStrings = {
        minRead: '{n} min read',
        updated: 'Updated {date}',
        paywall: 'Behind a paywall: this may be only a preview.',
        image: 'Image'
    };

    // An adult's reading speed, as the app's `Extract.wordsPerMinute`.
    var VanillaExtract_WordsPerMinute = 230;
    // Fewer words than this on a paywalled page is probably its preview (`Extract.previewWordLimit`).
    var VanillaExtract_PreviewWordLimit = 400;

    // `options`: `locale` and `timeZone` for dates (the person's own by default), and `strings` to
    // replace any of `VanillaExtract_ReaderStrings` with translated ones.
    function VanillaExtract_Render(extract, options) {
        options = options || {};
        var doc = options.document || document;
        var strings = Object.assign({}, VanillaExtract_ReaderStrings, options.strings || {});
        var pageURL = safeURL(extract.url);

        var article = doc.createElement('article');
        article.className = 've-article';
        if (extract.lang) article.lang = extract.lang;
        if (extract.dir === 'rtl' || extract.dir === 'ltr' || extract.dir === 'auto') article.dir = extract.dir;

        // --- Header ------------------------------------------------------------------------------

        var header = doc.createElement('header');
        header.className = 've-header';
        var title = doc.createElement('h1');
        title.className = 've-title';
        title.textContent = trimmed(extract.title) || (pageURL ? pageURL.host : '');
        header.appendChild(title);

        var byline = trimmed(extract.byline);
        if (byline) header.appendChild(line('ve-byline', byline));
        var details = VanillaExtract_HeaderDetails(extract, options, strings);
        if (details) header.appendChild(line('ve-details', details));
        if (extract.isAccessibleForFree === false && VanillaExtract_WordCount(extract.textContent) < VanillaExtract_PreviewWordLimit) {
            header.appendChild(line('ve-notice', strings.paywall));
        }
        article.appendChild(header);

        // --- Body --------------------------------------------------------------------------------

        var body = doc.createElement('div');
        body.className = 've-body';
        var markdown = withAnchorMarkers(extract.content || '');
        var tokens = marked.lexer(markdown, { gfm: true });
        blocks(tokens, body);
        article.appendChild(body);
        return article;

        function line(className, text) {
            var element = doc.createElement('p');
            element.className = className;
            element.textContent = text;
            return element;
        }

        function blocks(tokens, parent) {
            tokens.forEach(function (token) { block(token, parent); });
        }

        function block(token, parent) {
            switch (token.type) {
            case 'heading':
                // The title is the h1, so the extract's own headings start a level down.
                var heading = doc.createElement('h' + Math.min(token.depth + 1, 6));
                heading.className = 've-h' + Math.min(token.depth, 4);
                inline(token.tokens, heading);
                parent.appendChild(heading);
                break;
            case 'paragraph':
                // A paragraph of nothing but images is the image block `MarkdownBlock` makes.
                var images = imagesOnly(token.tokens);
                if (images) {
                    images.forEach(function (image) { figure(image, parent); });
                } else {
                    var paragraph = doc.createElement('p');
                    inline(token.tokens, paragraph);
                    parent.appendChild(paragraph);
                }
                break;
            case 'text':
                // A tight list item's text, or loose text at the top level.
                var span = parent.nodeName === 'LI' ? parent : parent.appendChild(doc.createElement('p'));
                inline(token.tokens || [{ type: 'text', text: token.text }], span);
                break;
            case 'list':
                var list = doc.createElement(token.ordered ? 'ol' : 'ul');
                var start = parseInt(token.start, 10);
                if (token.ordered && start > 1) list.start = start;
                token.items.forEach(function (item) {
                    var entry = doc.createElement('li');
                    if (item.task) {
                        entry.className = 've-task';
                        entry.appendChild(doc.createTextNode(item.checked ? '☑︎ ' : '☐ '));
                    }
                    blocks(item.tokens.filter(function (child) { return child.type !== 'checkbox'; }), entry);
                    list.appendChild(entry);
                });
                parent.appendChild(list);
                break;
            case 'blockquote':
                var quote = doc.createElement('blockquote');
                blocks(token.tokens, quote);
                parent.appendChild(quote);
                break;
            case 'code':
                var pre = doc.createElement('pre');
                var code = doc.createElement('code');
                code.textContent = token.text;
                if (token.lang) code.dataset.language = token.lang.split(/\s/)[0];
                pre.appendChild(code);
                parent.appendChild(pre);
                break;
            case 'hr':
                parent.appendChild(doc.createElement('hr'));
                break;
            case 'table':
                parent.appendChild(table(token));
                break;
            // `space`, `def` and raw `html` blocks are left out.
            }
        }

        function table(token) {
            var scroller = doc.createElement('div');
            scroller.className = 've-table';
            var element = doc.createElement('table');
            var head = doc.createElement('thead');
            var row = doc.createElement('tr');
            token.header.forEach(function (cell, index) { row.appendChild(tableCell('th', cell, token.align[index])); });
            head.appendChild(row);
            element.appendChild(head);
            var rows = doc.createElement('tbody');
            token.rows.forEach(function (cells) {
                var tr = doc.createElement('tr');
                cells.forEach(function (cell, index) { tr.appendChild(tableCell('td', cell, token.align[index])); });
                rows.appendChild(tr);
            });
            element.appendChild(rows);
            scroller.appendChild(element);
            return scroller;
        }

        function tableCell(kind, cell, align) {
            var element = doc.createElement(kind);
            if (align === 'center' || align === 'right' || align === 'left') element.style.textAlign = align;
            inline(cell.tokens, element);
            return element;
        }

        // The images of a paragraph that holds nothing else (apart from spaces and line breaks).
        function imagesOnly(tokens) {
            var images = [];
            for (var i = 0; i < tokens.length; i++) {
                var token = tokens[i];
                if (token.type === 'image') images.push(token);
                else if (token.type === 'br' || (token.type === 'text' && !token.text.trim())) continue;
                else return null;
            }
            return images.length ? images : null;
        }

        function figure(token, parent) {
            var url = webURL(token.href);
            if (!url) return;
            var wrapper = doc.createElement('figure');
            wrapper.appendChild(image(token, url));
            parent.appendChild(wrapper);
        }

        function image(token, url) {
            var img = doc.createElement('img');
            img.src = url;
            img.alt = decode(token.text || '');
            img.loading = 'lazy';
            img.decoding = 'async';
            // `Extract.js` writes the page's own size for an image into its title ("640x480"), so space is
            // kept for it before it loads.
            var size = /^(\d+)x(\d+)$/.exec(token.title || '');
            if (size && +size[1] > 0 && +size[2] > 0) {
                img.width = +size[1];
                img.height = +size[2];
                img.style.aspectRatio = size[1] + ' / ' + size[2];
            }
            return img;
        }

        function inline(tokens, parent) {
            (tokens || []).forEach(function (token) {
                switch (token.type) {
                case 'text':
                    if (token.tokens) inline(token.tokens, parent);
                    else text(token.text, parent);
                    break;
                case 'escape':
                    parent.appendChild(doc.createTextNode(token.text));
                    break;
                case 'strong':
                case 'em':
                case 'del':
                    var styled = doc.createElement(token.type === 'del' ? 's' : token.type);
                    inline(token.tokens, styled);
                    parent.appendChild(styled);
                    break;
                case 'codespan':
                    var code = doc.createElement('code');
                    code.textContent = decode(token.text);
                    parent.appendChild(code);
                    break;
                case 'br':
                    parent.appendChild(doc.createElement('br'));
                    break;
                case 'link':
                    link(token, parent);
                    break;
                case 'image':
                    var url = webURL(token.href);
                    if (url) parent.appendChild(image(token, url));
                    break;
                // Raw `html` tags are left out; the text between them is still shown.
                }
            });
        }

        function link(token, parent) {
            var href = token.href || '';
            var element;
            if (href.charAt(0) === '#') {
                element = doc.createElement('a');
                element.href = '#' + anchorID(href.slice(1));
                element.className = 've-in-page';
            } else {
                var url = webURL(href) || (/^mailto:/i.test(href) ? href : null);
                if (!url) {
                    // An address that isn't for the web (`javascript:` and the like) leaves just its text.
                    inline(token.tokens, parent);
                    return;
                }
                element = doc.createElement('a');
                element.href = url;
            }
            if (token.title) element.title = decode(token.title);
            inline(token.tokens, element);
            parent.appendChild(element);
        }

        // Text, with `Extract.js`'s anchor markers made into the targets of the extract's in-page links.
        function text(value, parent) {
            var parts = decode(value).split(/([^]*)/);
            parts.forEach(function (part, index) {
                if (index % 2 === 0) {
                    if (part) parent.appendChild(doc.createTextNode(part));
                } else {
                    var target = doc.createElement('span');
                    target.id = anchorID(part);
                    target.className = 've-anchor';
                    parent.appendChild(target);
                }
            });
        }

        function anchorID(name) {
            var decoded = name;
            try { decoded = decodeURIComponent(name); } catch (error) { }
            return 've-anchor-' + decoded.replace(/\s/g, '_');
        }

        function webURL(href) {
            var url = safeURL(href, pageURL);
            return url && (url.protocol === 'http:' || url.protocol === 'https:') ? url.href : null;
        }
    }

    // The line under the byline, as `ReaderHeader` builds it: the site (unless the byline is just its
    // name), the day it was published, the day it was updated (if a day or more later), and the reading time.
    function VanillaExtract_HeaderDetails(extract, options, strings) {
        options = options || {};
        strings = strings || VanillaExtract_ReaderStrings;
        var parts = [];
        var url = safeURL(extract.url);
        var site = trimmed(extract.siteName) || (url ? url.host : null);
        var byline = trimmed(extract.byline);
        if (site && (!byline || site.toLowerCase() !== byline.toLowerCase())) parts.push(site);

        var published = date(extract.publishedTime);
        var modified = date(extract.modifiedTime);
        if (published) parts.push(VanillaExtract_Day(published, options));
        // A change within a day of publishing is a correction, not news.
        if (modified && (!published || modified - published >= 86400000)) {
            parts.push(strings.updated.replace('{date}', VanillaExtract_Day(modified, options)));
        }
        var words = VanillaExtract_WordCount(extract.textContent);
        if (words > 0) {
            parts.push(strings.minRead.replace('{n}', Math.max(1, Math.ceil(words / VanillaExtract_WordsPerMinute))));
        }
        return parts.length ? parts.join(' · ') : null;

        function date(value) {
            if (!value) return null;
            var parsed = new Date(value);
            return isNaN(parsed) ? null : parsed;
        }
    }

    // A date as the reader shows it ("Oct 19, 2026"). One at exactly midnight UTC is how `Extract.js`
    // records a page that gave only a day, so it's that day everywhere, not the day before in the Americas.
    function VanillaExtract_Day(date, options) {
        options = options || {};
        var isDayOnly = date.getTime() % 86400000 === 0;
        var format = { year: 'numeric', month: 'short', day: 'numeric', calendar: 'gregory' };
        if (isDayOnly) format.timeZone = 'UTC';
        else if (options.timeZone) format.timeZone = options.timeZone;
        return new Intl.DateTimeFormat(options.locale, format).format(date);
    }

    function VanillaExtract_WordCount(text) {
        var words = (text || '').trim().split(/\s+/);
        return words[0] ? words.length : 0;
    }

    function trimmed(text) {
        text = typeof text === 'string' ? text.trim() : '';
        return text || null;
    }

    function safeURL(value, base) {
        if (!value) return null;
        try {
            return base ? new URL(value, base) : new URL(value);
        } catch (error) {
            return null;
        }
    }

    // `Extract.js` marks where an in-page link lands as `^[​](anchor: "name")​` (the syntax the app's
    // Markdown parser reads). marked doesn't know it, so each becomes a private-use pair around the name,
    // which the text then turns into an anchor.
    function withAnchorMarkers(markdown) {
        return markdown.replace(/\^\[​\]\(anchor: "([^"]*)"\)​/g, '$1')
            // A picture's caption (`Extract.js`'s `addCaptionMarkers`) reads as the paragraph it is.
            .replace(/\^\[​\]\(caption: true\)​/g, '');
    }

    // Markdown text keeps the page's character references ("&amp;"). Decoded in a document of its own,
    // which runs nothing and loads nothing, and read back as text.
    var VanillaExtract_DecodeDocument = null;
    function decode(value) {
        if (!value || value.indexOf('&') < 0) return value || '';
        VanillaExtract_DecodeDocument = VanillaExtract_DecodeDocument || document.implementation.createHTMLDocument('');
        var area = VanillaExtract_DecodeDocument.createElement('textarea');
        area.innerHTML = value;
        return area.value;
    }

    // Only these are seen outside this file; the helpers stay out of the page's script world, which
    // Extract.js and the others share.
    globalThis.VanillaExtract_ReaderStrings = VanillaExtract_ReaderStrings;
    globalThis.VanillaExtract_Render = VanillaExtract_Render;
    globalThis.VanillaExtract_HeaderDetails = VanillaExtract_HeaderDetails;
    globalThis.VanillaExtract_Day = VanillaExtract_Day;
    globalThis.VanillaExtract_WordCount = VanillaExtract_WordCount;
})();
