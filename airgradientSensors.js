// AirGradient local-server payload normalization and sensor-domain helpers.
// Keep this module framework-free; Shell and preferences code consume its data
// structures instead of reaching into raw JSON payloads.
const STATUS_ORDER = {
    green: 0,
    yellow: 1,
    orange: 2,
    red: 3,
    purple: 4,
    maroon: 5,
    gray: 6,
};

export const StatusColor = Object.freeze({
    Green: "green",
    Yellow: "yellow",
    Orange: "orange",
    Red: "red",
    Purple: "purple",
    Maroon: "maroon",
    Gray: "gray",
});

export function parseAirMeasurements(raw) {
    const payload = normalizePayload(raw);

    const { value: nox, unit: noxUnit } = extractUnitTaggedValue(
        payload,
        ["nox", "no2", "nox_ppb"],
        ["noxIndex", "nox_index"],
    );

    // A `tvoc_ppm` key is parts-per-*million*; the threshold bands below are
    // all parts-per-billion, so scale it before anything else sees the value.
    // Without this, 0.8 ppm (= 800 ppb, a critical level) renders as "0.8 ppb"
    // in green with no alert. Resolved ahead of the generic lookup so the
    // ppm key can never be picked up and mislabelled as ppb.
    const tvocPpm = extractMeasurementValue(payload, ["tvoc_ppm"]);
    const { value: tvoc, unit: tvocUnit } =
        tvocPpm === null
            ? extractUnitTaggedValue(
                  payload,
                  ["tvoc", "tvoc_ppb", "voc"],
                  ["tvocIndex", "tvoc_index"],
              )
            : { value: tvocPpm * 1000, unit: "ppb" };

    const pm25 = extractMeasurementValue(payload, [
        "pm02",
        "pm2_5",
        "pm25",
        "pm2.5",
    ]);
    const pm003Count = extractMeasurementValue(payload, [
        "pm003Count",
        "pm003_count",
        "pm0_3_count",
    ]);

    return {
        temperature: extractMeasurementValue(payload, [
            "atmpCompensated",
            "temperatureCompensated",
            "temperature_compensated",
            "atmp",
            "temperature",
            "temp",
            "temp_c",
            "temperature_c",
            "temperatureC",
        ]),
        humidity: extractMeasurementValue(payload, [
            "rhumCompensated",
            "humidityCompensated",
            "humidity_compensated",
            "rhum",
            "humidity",
            "hum",
            "relative_humidity",
            "rh",
            "humidity_pct",
        ]),
        aqi:
            extractMeasurementValue(payload, ["aqi", "air_quality_index"]) ??
            (pm25 === null ? null : pm25ToUsAqi(pm25)),
        co2: extractMeasurementValue(payload, ["rco2", "co2", "co2_ppm"]),
        nox,
        noxUnit,
        tvoc,
        tvocUnit,
        pm1: extractMeasurementValue(payload, [
            "pm1",
            "pm1.0",
            "pm01",
            "pm_1_0",
        ]),
        pm25,
        pm10: extractMeasurementValue(payload, ["pm10", "pm10_0"]),
        pm003Count,
    };
}

export function co2StatusColor(value) {
    const number = asFiniteNumber(value);
    if (number === null) return StatusColor.Gray;
    if (number < 800) return StatusColor.Green;
    if (number < 1200) return StatusColor.Yellow;
    if (number < 2000) return StatusColor.Orange;
    return StatusColor.Red;
}

export function pm25StatusColor(value) {
    const number = asFiniteNumber(value);
    if (number === null) return StatusColor.Gray;
    if (number < 12) return StatusColor.Green;
    if (number < 35) return StatusColor.Yellow;
    if (number < 55) return StatusColor.Orange;
    return StatusColor.Red;
}

// Sensirion VOC/NOx sensors report either a raw ppb concentration or a
// unitless 0-500 "index" relative to a rolling baseline; the two scales need
// different cutoffs. ppb bands below follow common TVOC/NOx ppb exposure
// guidance. Index bands for TVOC follow AirGradient's published VOC Index
// bands (baseline 100; 101-199 slight, 200-249 moderate, 250-349 significant,
// 350-500 severe increase): https://www.airgradient.com/blog/explaining-voc-tvoc-and-voc-index/
// NOx Index has no published severity bands. Sensirion documents a baseline of
// ~1 that ticks into single digits during normal indoor activity, so the green
// band runs to 20; above that the index cutoffs reuse the ppb bands, which
// keeps them aligned with classifyNoxAlert in airgradientAlerts.js.
export function tvocStatusColor(value, unit = "ppb") {
    const number = asFiniteNumber(value);
    if (number === null) return StatusColor.Gray;

    if (unit === "index") {
        if (number < 200) return StatusColor.Green;
        if (number < 250) return StatusColor.Yellow;
        if (number < 350) return StatusColor.Orange;
        return StatusColor.Red;
    }

    if (number < 65) return StatusColor.Green;
    if (number < 220) return StatusColor.Yellow;
    if (number < 660) return StatusColor.Orange;
    return StatusColor.Red;
}

export function noxStatusColor(value, unit = "ppb") {
    const number = asFiniteNumber(value);
    if (number === null) return StatusColor.Gray;

    if (unit === "index") {
        if (number < 20) return StatusColor.Green;
        if (number < 50) return StatusColor.Yellow;
        if (number < 200) return StatusColor.Orange;
        return StatusColor.Red;
    }

    if (number < 20) return StatusColor.Green;
    if (number < 50) return StatusColor.Yellow;
    if (number < 150) return StatusColor.Orange;
    return StatusColor.Red;
}

export function aqiStatusColor(value) {
    const number = asFiniteNumber(value);
    if (number === null) return StatusColor.Gray;
    if (number <= 50) return StatusColor.Green;
    if (number <= 100) return StatusColor.Yellow;
    if (number <= 150) return StatusColor.Orange;
    if (number <= 200) return StatusColor.Red;
    if (number <= 300) return StatusColor.Purple;
    return StatusColor.Maroon;
}

export function overallStatus(snapshot) {
    if (!snapshot || typeof snapshot !== "object") return StatusColor.Gray;

    const colors = [
        metricStatus(snapshot.aqi, aqiStatusColor),
        metricStatus(snapshot.pm25, pm25StatusColor),
        metricStatus(snapshot.co2, co2StatusColor),
        metricStatus(snapshot.tvoc, tvocStatusColor, snapshot.tvocUnit),
        metricStatus(snapshot.nox, noxStatusColor, snapshot.noxUnit),
    ].filter((color) => color !== null);

    if (colors.length === 0) return StatusColor.Gray;

    return colors.reduce(
        (worst, color) =>
            STATUS_ORDER[color] > STATUS_ORDER[worst] ? color : worst,
        StatusColor.Green,
    );
}

export function formatMetricValue(value) {
    const number = asFiniteNumber(value);
    if (number === null) return "--";
    if (Math.abs(number) >= 100 || Math.abs(fraction(number)) < 0.05)
        return number.toFixed(0);
    return number.toFixed(1);
}

/**
 * Describes how a reading moved since the previous one, as a short label such
 * as `"↑ +12 ppm"`. Returns an object rather than a bare string so the popup's
 * call sites stay stable if a trend ever needs more than text.
 *
 * The label is deliberately direction-only, not good/bad: whether a rise is an
 * improvement depends on the metric, and severity is already carried by the
 * status colour on the value itself.
 */
export function trend(current, previous, unit = "") {
    const currentNumber = asFiniteNumber(current);
    if (currentNumber === null) return { label: "No reading" };

    const previousNumber = asFiniteNumber(previous);
    if (previousNumber === null) return { label: "No previous reading" };

    const delta = currentNumber - previousNumber;

    // Below the rounding resolution of formatDelta, so "+0.0" would be a lie.
    if (Math.abs(delta) < 0.05) return { label: withUnit("→ 0", unit) };

    const arrow = delta > 0 ? "↑" : "↓";
    const sign = delta > 0 ? "+" : "";

    return { label: withUnit(`${arrow} ${sign}${formatDelta(delta)}`, unit) };
}

function normalizePayload(raw) {
    if (raw === null || raw === undefined) return {};
    if (typeof raw !== "string") return raw;

    return JSON.parse(raw);
}

function extractMeasurementValue(raw, candidates) {
    // `findNestedKey` already checks the node it is handed, under both the
    // given key and its lowercase form, before recursing — so trying the
    // direct/lowercase lookups here first would repeat work in the same order.
    for (const name of candidates) {
        const found = findNestedKey(raw, name);
        if (found !== null) return found;
    }

    return null;
}

function extractUnitTaggedValue(raw, primaryCandidates, indexCandidates) {
    const primary = extractMeasurementValue(raw, primaryCandidates);
    if (primary !== null) return { value: primary, unit: "ppb" };

    const index = extractMeasurementValue(raw, indexCandidates);
    if (index !== null) return { value: index, unit: "index" };

    return { value: null, unit: null };
}

function directKeyValue(raw, key) {
    if (!isPlainObject(raw) || !Object.hasOwn(raw, key)) return null;
    return asFiniteNumber(raw[key]);
}

function findNestedKey(raw, key) {
    if (Array.isArray(raw)) {
        for (const item of raw) {
            const found = findNestedKey(item, key);
            if (found !== null) return found;
        }
        return null;
    }

    if (!isPlainObject(raw)) return null;

    const direct = directKeyValue(raw, key);
    if (direct !== null) return direct;

    const lower = key.toLowerCase();
    const lowerDirect = directKeyValue(raw, lower);
    if (lowerDirect !== null) return lowerDirect;

    for (const value of Object.values(raw)) {
        const found = findNestedKey(value, key);
        if (found !== null) return found;
    }

    return null;
}

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function asFiniteNumber(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (trimmed.length === 0) return null;
    const number = Number(trimmed);
    return Number.isFinite(number) ? number : null;
}

// EPA PM2.5-to-AQI breakpoints. Ranges are contiguous (each cLow equals the
// previous cHigh) so every non-negative value matches exactly one band; the
// previous table left 0.1-wide gaps between bands and merged the 301-400 and
// 401-500 bands into a single incorrect slope.
function pm25ToUsAqi(pm25) {
    if (pm25 < 0) return 0;

    const breakpoints = [
        [0, 12.0, 0, 50],
        [12.0, 35.4, 51, 100],
        [35.4, 55.4, 101, 150],
        [55.4, 150.4, 151, 200],
        [150.4, 250.4, 201, 300],
        [250.4, 350.4, 301, 400],
        [350.4, 500.4, 401, 500],
    ];

    for (const [cLow, cHigh, iLow, iHigh] of breakpoints) {
        if (pm25 <= cHigh)
            return ((iHigh - iLow) / (cHigh - cLow)) * (pm25 - cLow) + iLow;
    }

    return 500;
}

function metricStatus(value, classifier, unit) {
    return asFiniteNumber(value) === null ? null : classifier(value, unit);
}

function fraction(value) {
    return value - Math.trunc(value);
}

function formatDelta(value) {
    if (Math.abs(value) >= 10 || Math.abs(fraction(value)) < 0.05)
        return value.toFixed(0);
    return value.toFixed(1);
}

function withUnit(label, unit) {
    return unit ? `${label} ${unit}` : label;
}
