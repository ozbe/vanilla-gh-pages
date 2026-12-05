// CloudKit records of the Core Data mirror, as plain objects. Each record type is `CD_<Entity>`
// with fields `CD_<attribute>`; a to-one relationship is the related record's name in a string;
// tags and extracts are paired by `CDMR` records; a large binary value is an asset field
// (`CD_<attribute>_ckAsset`) in place of the bytes. See WEB_PLAN.md, Facts.

/// The fields the list needs, for `desiredKeys`: everything but bodies, files' data, and the
/// extract's structured data and recipe, which are long and only the reader shows.
export const LIST_KEYS = [
    'CD_entityName',
    // Extract
    'CD_title', 'CD_url', 'CD_siteName', 'CD_byline', 'CD_excerpt', 'CD_summary', 'CD_keyPoints',
    'CD_previewImageURL', 'CD_publishedAt', 'CD_savedAt', 'CD_timestamp', 'CD_modifiedAt',
    'CD_isRead', 'CD_progress', 'CD_wordCount', 'CD_language', 'CD_isRightToLeft',
    'CD_isPaywalled', 'CD_importSource', 'CD_body', 'CD_file',
    // Highlight
    'CD_extract', 'CD_quote', 'CD_prefix', 'CD_suffix', 'CD_note', 'CD_color', 'CD_blockIndex',
    'CD_offset', 'CD_createdAt', 'CD_id',
    // Tag (and ExtractFile's name)
    'CD_name', 'CD_normalizedName',
    // ExtractFile
    'CD_contentType',
    // CDMR
    'CD_relationships', 'CD_entityNames', 'CD_recordNames',
    // SavedFilter (with CD_id, CD_name, CD_createdAt and CD_modifiedAt above)
    'CD_symbol', 'CD_place', 'CD_criteria', 'CD_includesSearch', 'CD_showsCount', 'CD_isFavorite',
    'CD_order',
];

/// The fields the reader fetches for a body.
export const BODY_KEYS = ['CD_markdown', 'CD_markdown_ckAsset', 'CD_extract'];

/// The record types the web leaves alone: Discover's (kept on each device) and tag suggestions.
const SKIPPED = new Set(['CD_TagSuggestion', 'CD_Site', 'CD_SeenPost', 'CD_DismissedPost']);

function value(record, name) {
    const field = record.fields && record.fields[name];
    return field == null || field.value == null ? null : field.value;
}

function string(record, name) {
    const v = value(record, name);
    return typeof v === 'string' && v.length > 0 ? v : null;
}

function number(record, name, fallback = 0) {
    const v = value(record, name);
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/// Core Data's booleans are INT64 0 or 1.
function bool(record, name) {
    return number(record, name) !== 0;
}

/// A boolean with a default other than false, for a record written before the field was.
function boolOr(record, name, fallback) {
    const v = value(record, name);
    return typeof v === 'number' ? v !== 0 : fallback;
}

/// TIMESTAMPs are milliseconds since 1970.
function date(record, name) {
    const v = value(record, name);
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/// A BYTES field is base64 in CloudKit JS's records.
export function utf8FromBase64(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
}

/// An asset field's download address and size, or null.
function asset(record, name) {
    const v = value(record, name);
    return v && typeof v.downloadURL === 'string' ? { url: v.downloadURL, size: v.size ?? null } : null;
}

/// A record from zone changes, a fetch or a query, as `{ kind, id, tag, ... }`; `{ kind:
/// 'deleted', id }` for a deletion, which zone changes give with no record type; null for a type
/// the web leaves alone or doesn't know.
export function decode(record) {
    if (!record || !record.recordName) return null;
    const id = record.recordName;
    if (record.deleted || !record.recordType) return { kind: 'deleted', id };
    const tag = record.recordChangeTag ?? null;
    switch (record.recordType) {
        case 'CD_Extract':
            return {
                kind: 'extract', id, tag,
                title: string(record, 'CD_title'),
                url: string(record, 'CD_url'),
                siteName: string(record, 'CD_siteName'),
                byline: string(record, 'CD_byline'),
                excerpt: string(record, 'CD_excerpt'),
                summary: string(record, 'CD_summary'),
                keyPoints: string(record, 'CD_keyPoints'),
                previewImageURL: string(record, 'CD_previewImageURL'),
                publishedAt: date(record, 'CD_publishedAt'),
                savedAt: date(record, 'CD_savedAt') ?? date(record, 'CD_timestamp'),
                modifiedAt: date(record, 'CD_modifiedAt'),
                isRead: bool(record, 'CD_isRead'),
                progress: number(record, 'CD_progress'),
                wordCount: number(record, 'CD_wordCount'),
                language: string(record, 'CD_language'),
                isRightToLeft: bool(record, 'CD_isRightToLeft'),
                isPaywalled: bool(record, 'CD_isPaywalled'),
                importSource: string(record, 'CD_importSource'),
                body: string(record, 'CD_body'),
                file: string(record, 'CD_file'),
            };
        case 'CD_Highlight':
            return {
                kind: 'highlight', id, tag,
                extract: string(record, 'CD_extract'),
                quote: string(record, 'CD_quote') ?? '',
                prefix: string(record, 'CD_prefix') ?? '',
                suffix: string(record, 'CD_suffix') ?? '',
                note: string(record, 'CD_note'),
                color: string(record, 'CD_color') ?? 'yellow',
                blockIndex: number(record, 'CD_blockIndex'),
                offset: number(record, 'CD_offset'),
                createdAt: date(record, 'CD_createdAt'),
            };
        case 'CD_Tag':
            return {
                kind: 'tag', id, tag,
                name: string(record, 'CD_name') ?? '',
                normalizedName: string(record, 'CD_normalizedName'),
            };
        case 'CD_ExtractFile':
            return {
                kind: 'file', id, tag,
                extract: string(record, 'CD_extract'),
                name: string(record, 'CD_name'),
                contentType: string(record, 'CD_contentType'),
            };
        case 'CD_SavedFilter':
            // `filterID` is the filter's own id: two devices importing the same filters make two
            // records of it, of which one is kept (`savedFilters.js`).
            return {
                kind: 'savedFilter', id, tag,
                filterID: string(record, 'CD_id'),
                name: string(record, 'CD_name'),
                symbol: string(record, 'CD_symbol'),
                place: string(record, 'CD_place'),
                criteria: string(record, 'CD_criteria'),
                includesSearch: bool(record, 'CD_includesSearch'),
                showsCount: boolOr(record, 'CD_showsCount', true),
                isFavorite: boolOr(record, 'CD_isFavorite', true),
                order: number(record, 'CD_order'),
                createdAt: date(record, 'CD_createdAt'),
                modifiedAt: date(record, 'CD_modifiedAt'),
            };
        case 'CDMR':
            return pair(record, id, tag);
        default:
            return null;
    }
}

/// A many-to-many pair, `CD_entityNames` "Extract:Tag" (in either order) matching
/// `CD_recordNames` "<extract>:<tag>". Only extract–tag pairs are kept.
function pair(record, id, tag) {
    const entities = (string(record, 'CD_entityNames') ?? '').split(':');
    const names = (string(record, 'CD_recordNames') ?? '').split(':');
    if (entities.length !== 2 || names.length !== 2) return null;
    const e = entities.indexOf('Extract');
    const t = entities.indexOf('Tag');
    if (e < 0 || t < 0 || !names[e] || !names[t]) return null;
    return { kind: 'tagPair', id, tag, extract: names[e], tagID: names[t] };
}

/// A body record's Markdown: inline bytes, or where it's an asset, its address to download.
export function decodeBody(record) {
    if (!record || !record.recordName) return null;
    const bytes = string(record, 'CD_markdown');
    return {
        id: record.recordName,
        extract: string(record, 'CD_extract'),
        markdown: bytes ? utf8FromBase64(bytes) : null,
        asset: asset(record, 'CD_markdown_ckAsset'),
    };
}

/// The fields fetched for a kept file's contents.
export const FILE_KEYS = ['CD_data', 'CD_data_ckAsset', 'CD_name', 'CD_contentType'];

/// A kept file's record: its bytes (inline, as base64) or, for a large one, its asset to download.
export function decodeFile(record) {
    if (!record || !record.recordName) return null;
    return {
        id: record.recordName,
        name: string(record, 'CD_name'),
        contentType: string(record, 'CD_contentType'),
        base64: string(record, 'CD_data'),
        asset: asset(record, 'CD_data_ckAsset'),
    };
}

/// Whether a skipped type (for counting what was passed over).
export function isSkipped(record) {
    return record != null && SKIPPED.has(record.recordType);
}

/// A tag name folded for case and accents, as `Tag.normalize` (Foundation's folding): what tag names
/// are unique by. Only the combining accents go: an emoji's variation selector and the marks of
/// Hebrew or Devanagari are part of the name. Upper case first, so "ß" folds to "ss".
export function normalizeTagName(name) {
    return (name ?? '').trim().normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC').toUpperCase().toLowerCase();
}

/// A record name as Core Data makes them: an upper-case UUID.
export function newRecordName(random = globalThis.crypto) {
    return random.randomUUID().toUpperCase();
}

/// A new `Tag` as Core Data mirrors it: name, folded name and when it was made.
export function tagRecord(recordName, name, now = Date.now()) {
    return {
        recordName,
        recordType: 'CD_Tag',
        fields: {
            CD_entityName: { value: 'Tag', type: 'STRING' },
            CD_name: { value: name, type: 'STRING' },
            CD_normalizedName: { value: normalizeTagName(name), type: 'STRING' },
            CD_timestamp: { value: now, type: 'TIMESTAMP' },
        },
    };
}

/// The record pairing an extract with a tag, as Core Data writes it (checked on the owner's
/// container): its own UUID for a name, the relationships and entities in this order, and the
/// extract's name before the tag's.
export function tagPairRecord(recordName, extractName, tagName) {
    return {
        recordName,
        recordType: 'CDMR',
        fields: {
            CD_relationships: { value: 'tags:extracts', type: 'STRING' },
            CD_entityNames: { value: 'Extract:Tag', type: 'STRING' },
            CD_recordNames: { value: `${extractName}:${tagName}`, type: 'STRING' },
        },
    };
}

/// A new `Highlight` as Core Data mirrors it. An empty prefix or suffix isn't written, as
/// `Highlight.anchor` leaves it nil.
export function highlightRecord(recordName, extractName, anchor, { id = newRecordName(), now = Date.now() } = {}) {
    const fields = {
        CD_entityName: { value: 'Highlight', type: 'STRING' },
        CD_id: { value: id, type: 'STRING' },
        CD_extract: { value: extractName, type: 'STRING' },
        CD_quote: { value: anchor.quote, type: 'STRING' },
        CD_blockIndex: { value: anchor.blockIndex, type: 'INT64' },
        CD_offset: { value: anchor.offset, type: 'INT64' },
        CD_color: { value: 'yellow', type: 'STRING' },
        CD_createdAt: { value: now, type: 'TIMESTAMP' },
        CD_modifiedAt: { value: now, type: 'TIMESTAMP' },
    };
    if (anchor.prefix) fields.CD_prefix = { value: anchor.prefix, type: 'STRING' };
    if (anchor.suffix) fields.CD_suffix = { value: anchor.suffix, type: 'STRING' };
    return { recordName, recordType: 'CD_Highlight', fields };
}

/// A link saved without its text, for the app to extract when it's next open: what `vanilla save`
/// writes, with the model's defaults for the rest of what can't be nil.
export function linkRecord(recordName, url, now = Date.now()) {
    return {
        recordName,
        recordType: 'CD_Extract',
        fields: {
            CD_entityName: { value: 'Extract', type: 'STRING' },
            CD_url: { value: url, type: 'STRING' },
            CD_timestamp: { value: now, type: 'TIMESTAMP' },
            CD_savedAt: { value: now, type: 'TIMESTAMP' },
            CD_importSource: { value: 'web', type: 'STRING' },
            CD_isRead: { value: 0, type: 'INT64' },
            CD_isPaywalled: { value: 0, type: 'INT64' },
            CD_isRightToLeft: { value: 0, type: 'INT64' },
            CD_fillInAttempts: { value: 0, type: 'INT64' },
            CD_wordCount: { value: 0, type: 'INT64' },
            CD_progress: { value: 0, type: 'DOUBLE' },
        },
    };
}
