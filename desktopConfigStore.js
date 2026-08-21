// GJS-only file access for the shared `airgradient-desktop` config.
//
// This is the outer half of the config module pair: it reads the environment
// and the filesystem through GIO, while `desktopConfig.js` holds the pure
// rules. The split exists so the normalization logic stays testable under
// plain Node — GNOME Shell 45+ extensions may not use the legacy
// `imports.gi` global that a single dual-runtime file would require.
//
// Every filesystem call here is asynchronous. GNOME Shell runs extensions on
// the same main loop that draws the desktop, so a synchronous read blocks the
// entire session for as long as the disk takes to answer — on a slow or
// network-mounted home directory that is a visible freeze, and it is one of
// the things extension reviewers reject.
import Gio from "gi://Gio";
import GLib from "gi://GLib";

import {
    configDirPathFrom,
    configPathFrom,
    defaultConfig,
    normalizedConfig,
} from "./desktopConfig.js";

// Turns the callback-based GIO methods into promise-returning ones. Both are
// idempotent per prototype, so doing this at module scope is safe.
Gio._promisify(Gio.File.prototype, "load_contents_async");
// The bytes variant finishes through `replace_contents_finish`, so the finish
// function has to be named explicitly; GJS cannot derive it from the prefix.
Gio._promisify(
    Gio.File.prototype,
    "replace_contents_bytes_async",
    "replace_contents_finish",
);
Gio._promisify(Gio.File.prototype, "make_directory_async");

function configDirPath() {
    return configDirPathFrom(
        GLib.getenv("XDG_CONFIG_HOME"),
        GLib.getenv("HOME"),
    );
}

/** Absolute path of the JSON file shared with the desktop application. */
export function getConfigPath() {
    return configPathFrom(GLib.getenv("XDG_CONFIG_HOME"), GLib.getenv("HOME"));
}

/**
 * Reads and normalizes the shared config, falling back to defaults.
 *
 * A missing file is the normal first-run case and stays silent. A file that
 * exists but cannot be parsed is logged once: without that, a half-written or
 * hand-edited config silently blanks the user's server URL and the next save
 * from the preferences window overwrites it.
 *
 * @param {Gio.Cancellable} [cancellable] abandons the read, e.g. when the
 *   extension is disabled while the load is still in flight.
 * @returns {Promise<object>} the normalized config.
 */
export async function readDesktopConfig(cancellable = null) {
    const path = getConfigPath();
    let raw;

    try {
        const [contents] =
            await Gio.File.new_for_path(path).load_contents_async(cancellable);
        raw = new TextDecoder().decode(contents);
    } catch (error) {
        // Cancellation is the caller deliberately abandoning the read, so it
        // must propagate rather than being reported as "no config". Every
        // other failure - most often the file simply not existing yet - is the
        // normal first-run case and falls back to defaults.
        if (isCancelled(error)) throw error;

        return defaultConfig();
    }

    try {
        return normalizedConfig(JSON.parse(raw));
    } catch (error) {
        console.warn(
            `AirGradient: ignoring malformed config at ${path}: ${error.message}`,
        );
        return defaultConfig();
    }
}

/**
 * Normalizes, writes, and returns the stored config. The returned value is what
 * actually landed on disk, so callers should display that rather than the input
 * they supplied.
 *
 * @returns {Promise<object>} the normalized config as written.
 */
export async function writeDesktopConfig(config) {
    const nextConfig = normalizedConfig(config);
    const contents = new TextEncoder().encode(
        `${JSON.stringify(nextConfig, null, 2)}\n`,
    );

    await ensureConfigDirectory();
    await Gio.File.new_for_path(getConfigPath()).replace_contents_bytes_async(
        new GLib.Bytes(contents),
        null,
        false,
        Gio.FileCreateFlags.REPLACE_DESTINATION,
        null,
    );

    return nextConfig;
}

async function ensureConfigDirectory() {
    try {
        // 0o700 by default for a private directory; the file may hold a LAN
        // address the user would rather not share with other accounts.
        await Gio.File.new_for_path(configDirPath()).make_directory_async(
            GLib.PRIORITY_DEFAULT,
            null,
        );
    } catch (error) {
        // Already there is the overwhelmingly common case, not a problem.
        if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
            throw error;
    }
}

function isCancelled(error) {
    return (
        typeof error?.matches === "function" &&
        error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)
    );
}
