// CloudKit JS for the library: signing in and out with an Apple Account, and the Core Data zone
// of the private database read three ways: its changes since a sync token, a record by name, and
// (where the owner has added indexes) queries. `CloudKit` is Apple's global from cloudkit.js.

export const ZONE = 'com.apple.coredata.cloudkit.zone';

/// CloudKit gives at most 200 records a page, whatever is asked for (WEB_PLAN.md, Facts).
export const PAGE = 200;

/// An error CloudKit sent back, with its code (`ckErrorCode`, such as `NOT_FOUND`).
export class CloudError extends Error {
    constructor(error) {
        super(error?.reason || error?.message || String(error));
        this.code = error?.ckErrorCode || error?.serverErrorCode || null;
    }
}

/// Whether a query failed for want of an index ("Field 'recordName' is not marked queryable"),
/// rather than for something that would fail for anything else too.
export function isMissingIndex(error) {
    return error?.code === 'BAD_REQUEST' && /not marked (queryable|sortable|searchable)/i.test(error.message);
}

/// Whether the sync token is no good any more and the zone must be read from the start.
export function isConflict(error) {
    return error?.code === 'CONFLICT';
}

/// Whether a save failed for now rather than for good: no connection, or iCloud busy. Such a
/// change waits and is sent again; any other failure is iCloud refusing it.
export function isTransient(error) {
    if (!error) return false;
    if (['NETWORK_ERROR', 'TRY_AGAIN_LATER', 'THROTTLED', 'SERVICE_UNAVAILABLE', 'ZONE_BUSY', 'INTERNAL_ERROR',
        'UNEXPECTED_SERVER_RESPONSE', 'UNKNOWN_ERROR'].includes(error.code)) return true;
    // A request the browser couldn't make at all (fetch's TypeError), or made with no connection.
    // Only a failed request: a TypeError from a mistake in code isn't one, nor is it fixed by waiting.
    if (error.name === 'TypeError' && /fetch|network|load failed|connection/i.test(error.message)) return true;
    return globalThis.navigator?.onLine === false;
}

export function isExpiredToken(error) {
    return error?.code === 'CHANGE_TOKEN_EXPIRED' || error?.code === 'ZONE_NOT_FOUND';
}

function check(response) {
    if (response && response.hasErrors) throw new CloudError(response.errors[0]);
    return response;
}

async function call(promise) {
    try {
        return check(await promise);
    } catch (error) {
        throw error instanceof CloudError ? error : new CloudError(error);
    }
}

/// The configuration with the environment the page's address asks for: `?env=development`
/// reads and writes the Development data that builds from Xcode sync with, for trying changes
/// against them; anything else is the configured one (Production), where the App Store's do.
export function pageConfig(config, location = globalThis.location) {
    const asked = new URLSearchParams(location?.search ?? '').get('env');
    if (asked !== 'development') return { ...config };
    return { ...config, environment: 'development', apiToken: config.developmentAPIToken ?? config.apiToken };
}

export class Cloud {
    /// `config`: `{ container, apiToken, environment }`; `buttons`: the ids of the elements
    /// CloudKit JS puts its sign-in and sign-out buttons in.
    constructor(CloudKit, config, buttons = { signIn: 'apple-sign-in-button', signOut: 'apple-sign-out-button' }) {
        CloudKit.configure({
            containers: [{
                containerIdentifier: config.container,
                apiTokenAuth: {
                    apiToken: config.apiToken,
                    persist: true,
                    signInButton: { id: buttons.signIn, theme: 'black' },
                    signOutButton: { id: buttons.signOut, theme: 'black' },
                },
                environment: config.environment,
            }],
        });
        this.container = CloudKit.getDefaultContainer();
        this.db = this.container.privateCloudDatabase;
        this.zoneID = { zoneName: ZONE };
        this.environment = config.environment;
    }

    /// The signed-in user (`{ userRecordName }`), or null; shows the sign-in button if signed out.
    async user() {
        return (await this.container.setUpAuth()) || null;
    }

    whenSignedIn() {
        return this.container.whenUserSignsIn();
    }

    whenSignedOut() {
        return this.container.whenUserSignsOut();
    }

    /// The zone's records changed since `token` (null: all of them), one page.
    async changes(token, desiredKeys) {
        const response = await call(this.db.fetchRecordZoneChanges({
            zoneID: this.zoneID, syncToken: token ?? undefined, resultsLimit: PAGE, desiredKeys,
        }));
        const zone = response.zones[0];
        return { records: zone.records, token: zone.syncToken, more: Boolean(zone.moreComing) };
    }

    /// One record by name, or null where it's gone. The zone goes in the options: a descriptor
    /// with it is NOT_FOUND.
    async record(recordName, desiredKeys) {
        try {
            const response = await call(this.db.fetchRecords([recordName], { zoneID: this.zoneID, desiredKeys }));
            return response.records[0] ?? null;
        } catch (error) {
            if (error.code === 'NOT_FOUND') return null;
            throw error;
        }
    }

    /// Saves changed fields of one record, as of `recordChangeTag`; only the fields given change.
    /// Returns the saved record, with its new change tag. Throws an error with code `CONFLICT`
    /// where the record changed in iCloud since that tag.
    async save(recordName, recordType, recordChangeTag, fields) {
        const response = await call(this.db.saveRecords(
            [{ recordName, recordType, recordChangeTag, fields }],
            { zoneID: this.zoneID },
        ));
        return response.records[0];
    }

    /// New records, saved together: all of them or, where one is refused, none (`atomic`).
    async create(records) {
        const response = await call(this.db.saveRecords(records, { zoneID: this.zoneID, atomic: true }));
        return response.records;
    }

    /// Deletes records by name, the zone in the options as for `record`: a descriptor with the zone
    /// is NOT_FOUND. NOT_FOUND counts as deleted only where fetching the records finds them gone.
    async remove(recordNames) {
        try {
            await call(this.db.deleteRecords(recordNames, { zoneID: this.zoneID }));
        } catch (error) {
            if (error.code !== 'NOT_FOUND') throw error;
            for (const name of recordNames) if (await this.record(name)) throw error;
        }
    }

    /// Extracts newest first, a page at a time: pass the last page back for the next. Needs the
    /// owner's indexes (`recordName` queryable, `CD_savedAt` sortable); throws an error
    /// `isMissingIndex` without them.
    async newest(desiredKeys, previous = null) {
        const response = previous
            ? await call(this.db.performQuery(previous.response))
            : await call(this.db.performQuery(
                { recordType: 'CD_Extract', sortBy: [{ fieldName: 'CD_savedAt', ascending: false }] },
                { zoneID: this.zoneID, resultsLimit: PAGE, desiredKeys },
            ));
        return { records: response.records, more: Boolean(response.moreComing), response };
    }

    /// An extract's highlights, by query (needs `CD_extract` queryable on `CD_Highlight`).
    async highlights(extractID, desiredKeys) {
        const response = await call(this.db.performQuery(
            {
                recordType: 'CD_Highlight',
                filterBy: [{ fieldName: 'CD_extract', comparator: 'EQUALS', fieldValue: { value: extractID } }],
            },
            { zoneID: this.zoneID, resultsLimit: PAGE, desiredKeys },
        ));
        return response.records;
    }
}
