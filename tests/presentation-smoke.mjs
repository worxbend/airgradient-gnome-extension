import assert from "node:assert/strict";

import {
    aqiDescription,
    aqiLevel,
    buildAqiViewModel,
    buildMetricViewModels,
    colorForStatus,
} from "../airgradientPresentation.js";

assert.equal(colorForStatus("maroon"), "#a51d2d");
assert.equal(aqiLevel(151), "Unhealthy");
assert.match(aqiDescription(250), /risk of health effects/u);

const current = {
    aqi: 71,
    co2: 900,
    humidity: 45,
    nox: 3,
    noxUnit: "index",
    pm003Count: 442,
    pm1: 4,
    pm10: 11,
    pm25: 13,
    temperature: 24.5,
    tvoc: 100,
    tvocUnit: "index",
};
const previous = {
    aqi: 80,
    co2: 700,
    pm25: 20,
    tvoc: 120,
};

const aqi = buildAqiViewModel(current, previous);
assert.equal(aqi.value, "71");
assert.equal(aqi.level, "Moderate");
assert.equal(aqi.status, "yellow");
assert.equal(aqi.color, colorForStatus("yellow"));
assert.equal(aqi.trend.label, "↓ -9 AQI");

const metrics = buildMetricViewModels(current, previous);
const co2 = metrics.find((metric) => metric.key === "co2");
const humidity = metrics.find((metric) => metric.key === "humidity");
const pm10 = metrics.find((metric) => metric.key === "pm10");
const tvoc = metrics.find((metric) => metric.key === "tvoc");

assert.equal(co2.status, "yellow");
assert.equal(co2.color, colorForStatus("yellow"));
assert.equal(co2.trend.label, "↑ +200 ppm");
assert.equal(humidity.status, "gray");
assert.equal(pm10.status, "gray");
assert.equal(tvoc.unit, "index");

// The popup builds its cards from an empty view model before the first fetch
// completes, and looks each card up by `key` — so this startup shape is a
// structural contract, not just a cosmetic default.
const empty = buildMetricViewModels(null, null);
assert.equal(empty.length, 9);
for (const view of empty) {
    assert.equal(view.value, "--");
    assert.equal(view.status, "gray");
    assert.ok(typeof view.key === "string" && view.key.length > 0);
}

const emptyAqi = buildAqiViewModel(null, null);
assert.equal(emptyAqi.value, "--");
assert.equal(emptyAqi.level, "Unknown");
assert.equal(emptyAqi.status, "gray");

// A snapshot with no unit tag falls back to the metric's declared unit.
assert.equal(
    buildMetricViewModels({ tvoc: 300 }, null).find((m) => m.key === "tvoc")
        .unit,
    "ppb",
);
assert.equal(colorForStatus("nonsense"), colorForStatus("gray"));

console.log("presentation smoke tests passed");
