import assert from "node:assert/strict";

import { AlertMonitor, AlertSeverity } from "../airgradientAlerts.js";
import {
    aqiStatusColor,
    co2StatusColor,
    formatMetricValue,
    noxStatusColor,
    overallStatus,
    parseAirMeasurements,
    pm25StatusColor,
    trend,
    tvocStatusColor,
} from "../airgradientSensors.js";

const localServerPayload = {
    wifi: -46,
    serialno: "ecda3b1eaaaf",
    rco2: 447,
    pm01: 3,
    pm02: 7,
    pm10: 8,
    pm003Count: 442,
    atmp: 25.87,
    atmpCompensated: 24.47,
    rhum: 43,
    rhumCompensated: 49,
    tvocIndex: 100,
    tvocRaw: 33051,
    noxIndex: 1,
    noxRaw: 16307,
};

const snapshot = parseAirMeasurements(localServerPayload);

assert.equal(snapshot.co2, 447);
assert.equal(snapshot.pm1, 3);
assert.equal(snapshot.pm25, 7);
assert.equal(snapshot.pm10, 8);
assert.equal(snapshot.pm003Count, 442);
assert.equal(snapshot.temperature, 24.47);
assert.equal(snapshot.humidity, 49);
assert.equal(snapshot.tvoc, 100);
assert.equal(snapshot.tvocUnit, "index");
assert.equal(snapshot.nox, 1);
assert.equal(snapshot.noxUnit, "index");
assert.equal(Math.round(snapshot.aqi), 29);

const nestedPayload = {
    device: {
        measurements: [
            {
                rco2: "812",
                pm02: "13.2",
                atmpCompensated: "22.4",
                rhumCompensated: "45.5",
            },
            {
                tvocIndex: "110",
                noxIndex: "3",
                pm003Count: "1200",
            },
        ],
    },
};

const nested = parseAirMeasurements(nestedPayload);

assert.equal(nested.co2, 812);
assert.equal(nested.pm25, 13.2);
assert.equal(nested.temperature, 22.4);
assert.equal(nested.humidity, 45.5);
assert.equal(nested.tvoc, 110);
assert.equal(nested.tvocUnit, "index");
assert.equal(nested.nox, 3);
assert.equal(nested.noxUnit, "index");
assert.equal(nested.pm003Count, 1200);

assert.equal(co2StatusColor(799.9), "green");
assert.equal(co2StatusColor(800), "yellow");
assert.equal(pm25StatusColor(35), "orange");
assert.equal(aqiStatusColor(301), "maroon");
assert.equal(overallStatus({ aqi: 42, co2: 1500, pm25: 8 }), "orange");
assert.equal(overallStatus({ aqi: 350, co2: 700, pm25: 8 }), "maroon");

// Regression: PM2.5 values that used to fall in the gaps between EPA
// breakpoints (e.g. 12.1-12.05) must not fall through to the AQI-500 fallback.
assert.equal(Math.round(parseAirMeasurements({ pm02: 12.05 }).aqi), 51);
assert.equal(Math.round(parseAirMeasurements({ pm02: 350.4 }).aqi), 400);
assert.equal(Math.round(parseAirMeasurements({ pm02: 300 }).aqi), 350);

// Regression: NOx/TVOC unit tagging must follow whichever candidate key
// actually supplied the value, not just "is an index key present anywhere".
const mixedUnits = parseAirMeasurements({ nox_ppb: 5, noxIndex: 300 });
assert.equal(mixedUnits.nox, 5);
assert.equal(mixedUnits.noxUnit, "ppb");

// Regression: index-scale NOx/TVOC readings must not be classified with
// ppb-scale thresholds.
assert.equal(tvocStatusColor(100, "index"), "green");
assert.equal(tvocStatusColor(100, "ppb"), "yellow");
assert.equal(noxStatusColor(1, "index"), "green");
assert.equal(noxStatusColor(1, "ppb"), "green");
assert.equal(noxStatusColor(100, "index"), "orange");
assert.equal(noxStatusColor(100, "ppb"), "orange");

// Regression: a corrupted/partial 200 OK body must surface as an error
// instead of silently becoming an all-null "successful" reading.
assert.throws(() => parseAirMeasurements("{not valid json"));

assert.equal(formatMetricValue(24.47), "24.5");
assert.equal(formatMetricValue(100.2), "100");
assert.equal(formatMetricValue(9), "9");
assert.deepEqual(trend(7, 13.2, "µg/m³"), { label: "↓ -6.2 µg/m³" });
assert.deepEqual(trend(25, 22, "C"), { label: "↑ +3 C" });
assert.deepEqual(trend(10, 10.01), { label: "→ 0" });
assert.deepEqual(trend(null, 5), { label: "No reading" });
assert.deepEqual(trend(5, null), { label: "No previous reading" });
assert.equal(formatMetricValue(null), "--");

// Regression: a `tvoc_ppm` key is parts-per-million and must be scaled to the
// parts-per-billion the threshold bands use. Before the fix, 0.8 ppm (a
// critical 800 ppb) displayed as "0.8 ppb" in green and raised no alert.
const ppmSnapshot = parseAirMeasurements({ tvoc_ppm: 0.8 });
assert.equal(ppmSnapshot.tvoc, 800);
assert.equal(ppmSnapshot.tvocUnit, "ppb");
assert.equal(tvocStatusColor(ppmSnapshot.tvoc, ppmSnapshot.tvocUnit), "red");

// Regression: Sensirion's NOx Index baseline is ~1 and drifts into single
// digits during normal activity, so those readings must stay green.
assert.equal(noxStatusColor(3, "index"), "green");
assert.equal(noxStatusColor(19, "index"), "green");
assert.equal(noxStatusColor(60, "index"), "orange");

// Snapshots with nothing classifiable, and the unit-aware worst-of reduce.
assert.equal(overallStatus(null), "gray");
assert.equal(overallStatus({}), "gray");
assert.equal(overallStatus({ tvoc: 220, tvocUnit: "index" }), "yellow");
assert.equal(overallStatus({ tvoc: 220 }), "orange");

// The HTTP client hands parseAirMeasurements a raw JSON string, not an object.
assert.equal(parseAirMeasurements(null).co2, null);
assert.equal(parseAirMeasurements(JSON.stringify({ rco2: 500 })).co2, 500);
// An explicit AQI from the device wins over the PM2.5-derived fallback.
assert.equal(parseAirMeasurements({ aqi: 42, pm02: 200 }).aqi, 42);
assert.equal(parseAirMeasurements({ pm02: -1 }).aqi, 0);
assert.equal(parseAirMeasurements({ pm02: 900 }).aqi, 500);

const monitor = new AlertMonitor(true);
const notice = { co2: 900 };

assert.deepEqual(monitor.evaluate(notice, 0), []);
let alerts = monitor.evaluate(notice, 0);
assert.equal(alerts.length, 1);
assert.equal(alerts[0].severity, AlertSeverity.Notice);
assert.equal(alerts[0].title, "CO2 is above 800 ppm");
assert.deepEqual(monitor.evaluate(notice, 60 * 1000), []);

alerts = monitor.evaluate({ co2: 2101 }, 60 * 1000);
assert.equal(alerts.length, 1);
assert.equal(alerts[0].severity, AlertSeverity.Critical);

assert.equal(monitor.recordFetchError("timeout", 2 * 60 * 1000), null);
assert.equal(monitor.recordFetchError("timeout", 2 * 60 * 1000), null);
const offline = monitor.recordFetchError("connection refused", 2 * 60 * 1000);
assert.equal(offline.severity, AlertSeverity.Warning);
assert.match(offline.body, /connection refused/);

const cooldownMonitor = new AlertMonitor(true);
assert.deepEqual(cooldownMonitor.evaluate({ pm25: 80 }, 0), []);
assert.equal(cooldownMonitor.evaluate({ pm25: 80 }, 0).length, 1);
assert.deepEqual(cooldownMonitor.evaluate({ pm25: 80 }, 60 * 1000), []);
assert.equal(cooldownMonitor.evaluate({ pm25: 80 }, 20 * 60 * 1000).length, 1);

const recoveryMonitor = new AlertMonitor(true);
assert.deepEqual(recoveryMonitor.evaluate({ pm25: 80 }, 0), []);
assert.deepEqual(recoveryMonitor.evaluate({ pm25: 8 }, 60 * 1000), []);
assert.deepEqual(recoveryMonitor.evaluate({ pm25: 80 }, 2 * 60 * 1000), []);
assert.equal(recoveryMonitor.evaluate({ pm25: 80 }, 3 * 60 * 1000).length, 1);

// Regression: recovering from an alert must clear its cooldown. Before the
// fix, an alert that fired and then recovered left a stale 20-minute
// suppression behind, so a later hazardous spike produced no notification at
// all — the case that matters most for a health-monitoring extension.
const spikeMonitor = new AlertMonitor(true);
assert.deepEqual(spikeMonitor.evaluate({ pm25: 80 }, 0), []);
assert.equal(spikeMonitor.evaluate({ pm25: 80 }, 60 * 1000).length, 1);
assert.deepEqual(spikeMonitor.evaluate({ pm25: 8 }, 120 * 1000), []);
assert.deepEqual(spikeMonitor.evaluate({ pm25: 400 }, 300 * 1000), []);
const spike = spikeMonitor.evaluate({ pm25: 400 }, 360 * 1000);
assert.equal(spike.length, 1);
assert.equal(spike[0].severity, AlertSeverity.Critical);

// Same rule for the device-offline alert, which can never escalate (it is
// always a Warning) and so depends entirely on the cooldown being cleared.
const offlineMonitor = new AlertMonitor(true);
for (const at of [0, 30])
    assert.equal(offlineMonitor.recordFetchError("timeout", at * 1000), null);
assert.notEqual(offlineMonitor.recordFetchError("timeout", 60 * 1000), null);
assert.deepEqual(offlineMonitor.evaluate({ co2: 400 }, 90 * 1000), []);
for (const at of [120, 150])
    assert.equal(offlineMonitor.recordFetchError("timeout", at * 1000), null);
assert.notEqual(offlineMonitor.recordFetchError("timeout", 180 * 1000), null);

// A successful reading resets the failure streak, so intermittent single
// failures never accumulate into a false "unreachable" alert.
const flakyMonitor = new AlertMonitor(true);
assert.equal(flakyMonitor.recordFetchError("timeout", 0), null);
assert.equal(flakyMonitor.recordFetchError("timeout", 1000), null);
flakyMonitor.evaluate({ co2: 400 }, 2000);
assert.equal(flakyMonitor.recordFetchError("timeout", 3000), null);

// De-escalation inside the cooldown stays quiet: the condition is improving,
// so there is nothing new to tell the user.
const deescalateMonitor = new AlertMonitor(true);
deescalateMonitor.evaluate({ co2: 2500 }, 0);
assert.equal(deescalateMonitor.evaluate({ co2: 2500 }, 1000).length, 1);
deescalateMonitor.evaluate({ co2: 900 }, 30 * 1000);
assert.deepEqual(deescalateMonitor.evaluate({ co2: 900 }, 60 * 1000), []);

// Humidity has two policies (too dry, too damp) sharing one reading.
for (const [humidity, expected] of [
    [25, AlertSeverity.Notice],
    [50, null],
    [70, AlertSeverity.Notice],
    [80, AlertSeverity.Critical],
]) {
    const humidityMonitor = new AlertMonitor(true);
    humidityMonitor.evaluate({ humidity }, 0);
    const humidityAlerts = humidityMonitor.evaluate({ humidity }, 1000);

    if (expected === null) assert.deepEqual(humidityAlerts, []);
    else assert.equal(humidityAlerts[0].severity, expected);
}

// The same number means different things on the index and ppb scales, so the
// alert severity must follow the unit the snapshot reports.
for (const [snapshotValues, expected] of [
    [{ tvoc: 400, tvocUnit: "index" }, AlertSeverity.Critical],
    [{ tvoc: 400, tvocUnit: "ppb" }, AlertSeverity.Warning],
    [{ nox: 100, noxUnit: "index" }, AlertSeverity.Warning],
    [{ nox: 200, noxUnit: "ppb" }, AlertSeverity.Critical],
]) {
    const unitMonitor = new AlertMonitor(true);
    unitMonitor.evaluate(snapshotValues, 0);
    assert.equal(
        unitMonitor.evaluate(snapshotValues, 1000)[0].severity,
        expected,
    );
}

// A disabled monitor is silent no matter how bad the air is.
const disabledMonitor = new AlertMonitor(false);
assert.deepEqual(disabledMonitor.evaluate({ co2: 5000 }, 0), []);
assert.deepEqual(disabledMonitor.evaluate({ co2: 5000 }, 1000), []);
assert.equal(disabledMonitor.recordFetchError("timeout", 0), null);

cooldownMonitor.setEnabled(false);
cooldownMonitor.setEnabled(true);
assert.deepEqual(cooldownMonitor.evaluate({ pm25: 200 }, 20 * 60 * 1000), []);

console.log("sensor smoke tests passed");
