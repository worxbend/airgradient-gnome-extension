// GNOME Shell popup adapter. It renders already-prepared view models and avoids
// owning sensor parsing, threshold, HTTP, or config policy.
import Clutter from "gi://Clutter";
import St from "gi://St";

import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";

import { StatusColor } from "./airgradientSensors.js";
import {
    buildAqiViewModel,
    buildMetricViewModels,
    colorForStatus,
} from "./airgradientPresentation.js";

/**
 * The always-visible top-bar icon. Its tint is the only air-quality signal a
 * user gets without opening the popup.
 */
export class PanelStatusIcon {
    constructor() {
        this.actor = new St.Icon({
            icon_name: "weather-fog-symbolic",
            style_class: "system-status-icon airgradient-panel-icon",
        });
    }

    /** @param {string} status one of the {@link StatusColor} values. */
    update(status) {
        // Gray means "no usable reading"; clear the override so the icon falls
        // back to the panel's own theme colour instead of looking washed out.
        this.actor.style =
            status === StatusColor.Gray
                ? ""
                : `color: ${colorForStatus(status)};`;
    }
}

export class AirGradientPopup {
    constructor({ menu, onRefresh, onOpenSettings }) {
        this._metricCardsByKey = new Map();
        this._build(menu, onRefresh, onOpenSettings);
    }

    /**
     * Releases every widget this class created.
     *
     * The menu items themselves belong to the PopupMenu and are torn down with
     * it, but the labels and cards held here are extra references that would
     * otherwise keep dead actors alive after the extension is disabled — the
     * leak reviewers look for. Dropping them to null also turns any stray use
     * after teardown into an immediate, obvious error instead of drawing into
     * a destroyed actor.
     */
    destroy() {
        for (const card of this._metricCardsByKey.values()) card.destroy();
        this._metricCardsByKey.clear();

        this._headerBox?.destroy();

        this._headerBox = null;
        this._titleLabel = null;
        this._subtitleLabel = null;
        this._statusLabel = null;
        this._footerLabel = null;
        this._aqiValueLabel = null;
        this._aqiLevelLabel = null;
        this._aqiDescriptionLabel = null;
        this._aqiTrendLabel = null;
    }

    updateSnapshot({ serverUrl, snapshot, previousSnapshot, updatedAt }) {
        this._subtitleLabel.text = `Updated ${updatedAt}`;
        this._footerLabel.text = serverUrl ?? "";
        this._updateAqi(buildAqiViewModel(snapshot, previousSnapshot));

        for (const view of buildMetricViewModels(snapshot, previousSnapshot))
            this._metricCardsByKey.get(view.key)?.update(view);

        this.setStatus("Latest measurements loaded.");
    }

    updateUnavailable(message, serverUrl) {
        this._subtitleLabel.text = "No fresh sensor data.";
        this._footerLabel.text = serverUrl ?? "";
        this.setStatus(`Fetch failed: ${message}`);
    }

    setStatus(message) {
        this._statusLabel.text = message;
    }

    _build(menu, onRefresh, onOpenSettings) {
        menu.box.add_style_class_name("airgradient-popup");
        menu.box.add_child(this._buildHeader());
        menu.addMenuItem(this._buildDashboardItem());

        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        menu.addMenuItem(this._buildStatusItem());
        menu.addMenuItem(this._buildActionItem("Refresh now", onRefresh));
        menu.addMenuItem(
            this._buildActionItem("Open Settings", onOpenSettings),
        );
        menu.addMenuItem(this._buildFooterItem());
    }

    _buildHeader() {
        this._headerBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: "airgradient-popup-header",
        });

        this._titleLabel = new St.Label({
            text: "AirGradient",
            style_class: "airgradient-popup-title",
        });
        this._subtitleLabel = new St.Label({
            text: "Waiting for sensor data.",
            style_class: "airgradient-popup-subtitle",
        });

        this._headerBox.add_child(this._titleLabel);
        this._headerBox.add_child(this._subtitleLabel);
        return this._headerBox;
    }

    _buildStaticItem() {
        return new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
        });
    }

    _buildDashboardItem() {
        const item = this._buildStaticItem();
        item.add_style_class_name("airgradient-dashboard-item");

        const dashboard = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: "airgradient-dashboard",
            x_expand: true,
        });
        // Cards are keyed by the stable metric key, never by the display name:
        // a renamed or translated label must not be able to break the layout.
        const cardsByKey = new Map(
            buildMetricViewModels(null, null).map((view) => [
                view.key,
                new MetricGaugeCard(view),
            ]),
        );
        const topRow = new St.BoxLayout({
            style_class: "airgradient-dashboard-top-row",
            x_expand: true,
        });
        const climateColumn = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: "airgradient-climate-column",
            x_expand: true,
        });

        this._addCards(climateColumn, [
            cardsByKey.get("temperature"),
            cardsByKey.get("humidity"),
        ]);
        topRow.add_child(this._buildAqiCard());
        topRow.add_child(climateColumn);

        dashboard.add_child(topRow);
        dashboard.add_child(
            this._buildCardRow([
                cardsByKey.get("co2"),
                cardsByKey.get("tvoc"),
                cardsByKey.get("nox"),
            ]),
        );
        dashboard.add_child(
            this._buildCardRow([
                cardsByKey.get("pm003Count"),
                cardsByKey.get("pm1"),
                cardsByKey.get("pm25"),
                cardsByKey.get("pm10"),
            ]),
        );

        this._metricCardsByKey = cardsByKey;
        item.add_child(dashboard);

        return item;
    }

    _buildAqiCard() {
        const card = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: "airgradient-primary-card",
            x_expand: true,
        });

        const top = new St.BoxLayout({ x_expand: true });
        this._aqiValueLabel = new St.Label({
            text: "--",
            style_class: "airgradient-aqi-value",
        });
        this._aqiLevelLabel = new St.Label({
            text: "Unknown",
            style_class: "airgradient-aqi-level",
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._aqiDescriptionLabel = new St.Label({
            text: "Waiting for a measurement.",
            style_class: "airgradient-aqi-description",
        });
        this._aqiTrendLabel = new St.Label({
            text: "No previous reading",
            style_class: "airgradient-popup-subtitle",
        });

        top.add_child(this._aqiValueLabel);
        top.add_child(this._aqiLevelLabel);
        card.add_child(top);
        card.add_child(this._aqiDescriptionLabel);
        card.add_child(this._aqiTrendLabel);

        return card;
    }

    _buildCardRow(cards) {
        const row = new St.BoxLayout({
            style_class: "airgradient-metric-card-row",
            x_expand: true,
        });

        this._addCards(row, cards);

        return row;
    }

    // Tolerates a missing card so a future metric-definition edit degrades to
    // an empty slot rather than tearing down the whole menu at construction.
    _addCards(container, cards) {
        for (const card of cards) if (card) container.add_child(card.actor);
    }

    _buildStatusItem() {
        const item = this._buildStaticItem();
        this._statusLabel = new St.Label({
            text: "Not updated yet.",
            style_class: "airgradient-popup-subtitle",
        });
        item.add_child(this._statusLabel);
        return item;
    }

    _buildActionItem(label, onActivated) {
        const item = new PopupMenu.PopupMenuItem(label);
        item.connect("activate", onActivated);
        return item;
    }

    _buildFooterItem() {
        const item = this._buildStaticItem();
        this._footerLabel = new St.Label({
            text: "",
            style_class: "airgradient-popup-footer",
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
        });
        item.add_child(this._footerLabel);
        return item;
    }

    _updateAqi(view) {
        this._aqiValueLabel.text = view.value;
        this._aqiLevelLabel.text = view.level;
        this._aqiDescriptionLabel.text = view.description;
        this._aqiValueLabel.style = valueColorStyle(view);
        applyTrend(this._aqiTrendLabel, view.trend);
    }
}

class MetricGaugeCard {
    constructor(initialView) {
        this.key = initialView.key;
        this.actor = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: "airgradient-metric-card",
            x_expand: true,
        });
        const top = new St.BoxLayout({
            style_class: "airgradient-card-top",
            x_expand: true,
        });
        const valueRow = new St.BoxLayout({
            style_class: "airgradient-card-value-row",
            x_expand: true,
        });

        this._nameLabel = new St.Label({
            style_class: "airgradient-metric-name",
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._valueLabel = new St.Label({
            style_class: "airgradient-metric-value",
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._unitLabel = new St.Label({
            style_class: "airgradient-metric-unit",
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._trendLabel = new St.Label({
            style_class: "airgradient-popup-subtitle",
            x_align: Clutter.ActorAlign.START,
        });

        top.add_child(this._nameLabel);
        valueRow.add_child(this._valueLabel);
        valueRow.add_child(this._unitLabel);
        this.actor.add_child(top);
        this.actor.add_child(valueRow);
        this.actor.add_child(this._trendLabel);

        this.update(initialView);
    }

    /** Releases this card's labels and the box that holds them. */
    destroy() {
        // Children first, then the container: destroying an actor already
        // disposes its children, but naming each one keeps the ownership
        // explicit rather than implied by the widget tree.
        this._nameLabel?.destroy();
        this._valueLabel?.destroy();
        this._unitLabel?.destroy();
        this._trendLabel?.destroy();
        this.actor?.destroy();

        this.actor = null;
        this._nameLabel = null;
        this._valueLabel = null;
        this._unitLabel = null;
        this._trendLabel = null;
    }

    update(view) {
        this._nameLabel.text = view.name;
        this._valueLabel.text = view.value;
        this._valueLabel.style = valueColorStyle(view);
        this._unitLabel.text = view.unit;
        applyTrend(this._trendLabel, view.trend);
    }
}

function applyTrend(label, trendView) {
    label.text = trendView.label;
}

function valueColorStyle(view) {
    if (view.status === StatusColor.Gray) return "";
    return view.color ? `color: ${view.color};` : "";
}
