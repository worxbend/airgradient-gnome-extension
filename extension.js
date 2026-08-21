// Composition root for the AirGradient panel extension.
//
// GNOME Shell loads this file and calls enable()/disable(). Everything below
// wires the framework-free domain modules (sensors, alerts, presentation) to
// the GNOME adapters (HTTP, config file, popup) and owns nothing but lifecycle:
// timers, the refresh flow, config reloads, and alert dispatch.
//
// GNOME's rule for extensions is that disable() must leave no trace — every
// timer, signal, and widget created here is undone in destroy().
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";

import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";

import { AirGradientHttpClient } from "./airgradientHttpClient.js";
import { AirGradientPopup, PanelStatusIcon } from "./airgradientPopup.js";
import { AlertMonitor } from "./airgradientAlerts.js";
import { StatusColor, overallStatus } from "./airgradientSensors.js";
import { configsEqual, defaultConfig } from "./desktopConfig.js";
import { readDesktopConfig } from "./desktopConfigStore.js";
import { DesktopConfigMonitor } from "./desktopConfigMonitor.js";

function currentTimeLabel() {
    return GLib.DateTime.new_now_local().format("%H:%M:%S");
}

const AirGradientIndicator = GObject.registerClass(
    // An explicit GTypeName keeps the registration predictable. GTypes are
    // process-global, so leaving GJS to derive one makes a fork or a
    // side-by-side development copy collide and fail to load.
    { GTypeName: "AirGradientMonitorIndicator" },
    class AirGradientIndicator extends PanelMenu.Button {
        constructor(extension) {
            super(0.0, extension.metadata.name, false);

            this._extension = extension;

            // The real config arrives asynchronously a moment later. Starting
            // from defaults keeps the constructor free of blocking file IO,
            // which on the Shell's main loop would freeze the whole desktop
            // for as long as the disk takes to answer.
            this._config = defaultConfig();
            this._configCancellable = new Gio.Cancellable();
            this._currentSnapshot = null;
            this._refreshTimerId = 0;

            // The one in-flight fetch, as `{ id, cancellable }`, or null when
            // idle. Holding it in a single field means there is exactly one
            // place to keep consistent when a request starts or finishes.
            this._pendingRequest = null;
            this._requestSerial = 0;

            this._alerts = new AlertMonitor(this._config.notifications_enabled);
            this._client = new AirGradientHttpClient(extension.metadata);
            this._configMonitor = new DesktopConfigMonitor(() =>
                this._loadConfigAndRefresh(),
            );

            this._panelIcon = new PanelStatusIcon();
            this.add_child(this._panelIcon.actor);
            this._popup = new AirGradientPopup({
                menu: this.menu,
                onOpenSettings: () => this._extension.openPreferences(),
                onRefresh: () => this._loadConfigAndRefresh(),
            });

            this._configMonitor.start();
            this._loadConfigAndRefresh();
        }

        destroy() {
            // Abandons any config read still in flight, so its continuation
            // returns before touching widgets that are about to go away.
            this._configCancellable.cancel();
            this._clearRefreshTimer();
            this._cancelPendingRequest();
            this._configMonitor.stop();
            this._client.destroy();
            this._popup.destroy();

            super.destroy();
        }

        /**
         * Re-reads the shared config file and fetches immediately. Used at
         * startup, by the file monitor, and by the popup's "Refresh now"
         * action, so a manual refresh always picks up a URL just saved in the
         * preferences window.
         *
         * Errors are swallowed rather than thrown: this is called from the
         * constructor and from Clutter signal handlers, neither of which can
         * await a rejection, and readDesktopConfig already falls back to
         * defaults for everything except deliberate cancellation.
         */
        _loadConfigAndRefresh() {
            this._reloadConfig()
                .then((changed) => {
                    // The read may have completed in the window between
                    // destroy() cancelling and this continuation running, in
                    // which case starting a timer or a fetch here would
                    // outlive the extension - exactly the leak disable() is
                    // supposed to prevent.
                    if (this._configCancellable.is_cancelled()) return;

                    if (changed) this._restartRefreshTimer();
                    this._refresh();
                })
                .catch(() => {
                    // Cancelled because the extension is being disabled.
                });
        }

        /** @returns {Promise<boolean>} whether any setting actually changed. */
        async _reloadConfig() {
            const nextConfig = await readDesktopConfig(this._configCancellable);
            const changed = !configsEqual(nextConfig, this._config);

            this._config = nextConfig;
            this._alerts.setEnabled(nextConfig.notifications_enabled);
            return changed;
        }

        _restartRefreshTimer() {
            this._clearRefreshTimer();
            if (!this._config.server_url) return;

            // The interval was already clamped to a sane range by
            // normalizeRefreshInterval when the config was read.
            this._refreshTimerId = GLib.timeout_add_seconds(
                GLib.PRIORITY_DEFAULT,
                this._config.refresh_interval_secs,
                () => {
                    this._refresh();
                    return GLib.SOURCE_CONTINUE;
                },
            );
        }

        _clearRefreshTimer() {
            if (this._refreshTimerId === 0) return;

            GLib.source_remove(this._refreshTimerId);
            this._refreshTimerId = 0;
        }

        _refresh() {
            if (!this._config.server_url) {
                this._cancelPendingRequest();
                this._showUnavailable(
                    "Configure an AirGradient local-server URL.",
                );
                return;
            }

            this._cancelPendingRequest();

            // The serial lets a late reply from a superseded request be
            // recognised and dropped, so a slow response can never overwrite a
            // newer one.
            const request = {
                id: ++this._requestSerial,
                cancellable: this._client.createCancellable(),
            };
            this._pendingRequest = request;
            this._popup.setStatus("Fetching measurements...");

            this._client.fetchCurrentMeasurements(
                this._config.server_url,
                request.cancellable,
                (error, snapshot) =>
                    this._handleFetchResult(request.id, error, snapshot),
            );
        }

        _cancelPendingRequest() {
            if (!this._pendingRequest) return;

            this._pendingRequest.cancellable.cancel();
            this._pendingRequest = null;
        }

        _handleFetchResult(requestId, error, snapshot) {
            if (requestId !== this._pendingRequest?.id) return;

            this._pendingRequest = null;

            if (error) {
                this._handleFetchError(error);
                return;
            }

            if (snapshot) this._handleFreshSnapshot(snapshot);
        }

        _handleFreshSnapshot(snapshot) {
            const previousSnapshot = this._currentSnapshot;
            this._currentSnapshot = snapshot;

            this._popup.updateSnapshot({
                previousSnapshot,
                serverUrl: this._config.server_url,
                snapshot,
                updatedAt: currentTimeLabel(),
            });
            this._panelIcon.update(overallStatus(snapshot));

            for (const alert of this._alerts.evaluate(snapshot))
                this._sendAlert(alert);
        }

        _handleFetchError(error) {
            const message = error.message ?? String(error);
            this._showUnavailable(message);

            const alert = this._alerts.recordFetchError(message);
            if (alert) this._sendAlert(alert);
        }

        _showUnavailable(message) {
            this._popup.updateUnavailable(message, this._config.server_url);
            this._panelIcon.update(StatusColor.Gray);
        }

        _sendAlert(alert) {
            Main.notify(alert.title, alert.body);
        }
    },
);

export default class AirGradientExtension extends Extension {
    enable() {
        this._indicator = new AirGradientIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable() {
        // Destroying the indicator removes it from the panel and, through its
        // own destroy(), releases the timer, the pending request, and the file
        // monitor. GNOME requires this to be complete: an extension may be
        // disabled and re-enabled many times in one session (e.g. on lock).
        this._indicator?.destroy();
        this._indicator = null;
    }
}
