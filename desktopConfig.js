// Shared config contract for the `airgradient-desktop` application.
//
// The extension deliberately does NOT use GSettings. Both applications read and
// write the same JSON file so a URL typed in either one takes effect in both.
// This module owns only the *shape* of that config plus the pure normalization
// rules; the actual file and environment access lives in `desktopConfigStore.js`.
//
// Keeping this half free of GNOME imports is what lets `tests/config-smoke.mjs`
// run the normalization rules under plain Node, with no Shell session required.
export const DEFAULT_REFRESH_INTERVAL_SECS = 30;
export const MIN_REFRESH_INTERVAL_SECS = 5;
export const MAX_REFRESH_INTERVAL_SECS = 3600;

const CONFIG_DIR_NAME = "airgradient-desktop";
const CONFIG_FILE_NAME = "config.json";

/** The path the AirGradient device serves its latest reading from. */
const MEASUREMENTS_PATH = "/measures/current";

/** Returns `value` as a trimmed string, or `null` when it is absent or blank. */
function nonEmptyText(value) {
    if (value === null || value === undefined) return null;

    const text = String(value).trim();
    return text.length === 0 ? null : text;
}

function trimTrailingSlashes(path) {
    if (path === "/") return path;

    return path.replace(/\/+$/u, "");
}

function appendPath(base, leaf) {
    const cleanedBase = trimTrailingSlashes(base);

    if (!cleanedBase || cleanedBase === ".") return leaf;
    if (cleanedBase === "/") return `/${leaf}`;

    return `${cleanedBase}/${leaf}`;
}

/**
 * Builds the config *directory* from environment values instead of reading the
 * environment itself, so the rule can be tested without a GJS runtime.
 *
 * Precedence matches the XDG base-directory spec: `$XDG_CONFIG_HOME`, else
 * `$HOME/.config`, else the current directory as a last resort.
 */
export function configDirPathFrom(xdgConfigHome, home) {
    const xdg = nonEmptyText(xdgConfigHome);
    const homeDir = nonEmptyText(home);
    const base = xdg ?? (homeDir ? appendPath(homeDir, ".config") : ".");

    return appendPath(base, CONFIG_DIR_NAME);
}

/** Builds the full `config.json` path. See {@link configDirPathFrom}. */
export function configPathFrom(xdgConfigHome, home) {
    return appendPath(configDirPathFrom(xdgConfigHome, home), CONFIG_FILE_NAME);
}

/**
 * Accepts what a user is likely to type — `192.168.1.201`, `http://host/page`,
 * `HTTPS://host` — and returns a bare `scheme://host` base URL, or `null` when
 * the input cannot be a local-server address.
 *
 * Path, query, and fragment are stripped because the extension always appends
 * its own endpoint path; a missing scheme defaults to `http` because these are
 * LAN devices without certificates.
 */
export function normalizeServerUrl(raw) {
    const trimmed = nonEmptyText(raw);
    if (trimmed === null) return null;

    const schemeMatch = trimmed.match(/^([a-z][a-z0-9+.-]*):\/\/(.*)$/iu);
    const scheme = schemeMatch ? schemeMatch[1].toLowerCase() : "http";
    const rest = schemeMatch ? schemeMatch[2] : trimmed;

    if (scheme !== "http" && scheme !== "https") return null;

    const hostEnd = rest.search(/[/?#]/u);
    const host = nonEmptyText(hostEnd === -1 ? rest : rest.slice(0, hostEnd));

    if (host === null || /\s/u.test(host)) return null;

    return `${scheme}://${host.replace(/\/+$/u, "")}`;
}

/** The URL the HTTP client polls for a `server_url` base. */
export function endpointForServerUrl(serverUrl) {
    return `${trimTrailingSlashes(serverUrl)}${MEASUREMENTS_PATH}`;
}

/**
 * Clamps rather than rejects: an out-of-range value in a hand-edited file
 * should still produce a working extension, not a broken one. This is the only
 * clamp in the codebase — callers can trust a normalized config.
 */
export function normalizeRefreshInterval(secs) {
    if (secs === null || secs === undefined || secs === "")
        return DEFAULT_REFRESH_INTERVAL_SECS;

    const value = Number(secs);

    if (!Number.isFinite(value)) return DEFAULT_REFRESH_INTERVAL_SECS;

    return Math.round(
        Math.min(
            MAX_REFRESH_INTERVAL_SECS,
            Math.max(MIN_REFRESH_INTERVAL_SECS, value),
        ),
    );
}

/** The config used when no file exists yet, or when one cannot be understood. */
export function defaultConfig() {
    return {
        server_url: null,
        refresh_interval_secs: DEFAULT_REFRESH_INTERVAL_SECS,
        notifications_enabled: true,
        start_minimized: false,
    };
}

/**
 * Coerces arbitrary parsed JSON into the full config shape. Every field is
 * given a value, so consumers never have to handle a partially populated
 * config. `start_minimized` is meaningless for a Shell extension but is
 * preserved so saving from here does not destroy the desktop app's setting.
 */
export function normalizedConfig(config) {
    const source = config && typeof config === "object" ? config : {};

    return {
        server_url: normalizeServerUrl(source.server_url),
        refresh_interval_secs: normalizeRefreshInterval(
            source.refresh_interval_secs,
        ),
        notifications_enabled:
            source.notifications_enabled === undefined
                ? true
                : Boolean(source.notifications_enabled),
        start_minimized:
            source.start_minimized === undefined
                ? false
                : Boolean(source.start_minimized),
    };
}

/**
 * Compares two normalized configs field by field. The field list is derived
 * from `defaultConfig()` so adding a setting there cannot be forgotten here —
 * a missed field would mean a changed setting silently fails to take effect.
 */
export function configsEqual(left, right) {
    return Object.keys(defaultConfig()).every(
        (key) => left?.[key] === right?.[key],
    );
}
