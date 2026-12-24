// Zero-dependency Node ESM unit tests for docs/js/engine.js and docs/js/metrics.js.
// Run: node --test tests/test_engine.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  scoreMetrics, rank, suggestWhatIfs, countryBottleneck,
  escapeHTML, matchClass, scoreText,
  resolveCountry, readHashState, writeHashState,
  haversineKm, estimateFlightHours, estimateTimezoneDiff, proximityScore,
} from "../docs/js/engine.js";
import {
  METRICS, METRIC_SECTIONS, ADVANCED_METRIC_SECTIONS, INVERTED,
  countryMetrics, homeDistanceInfo, withIndicators, describeSource, formatNumber, formatPopShort,
} from "../docs/js/metrics.js";

test("scoreMetrics computes sharper maximize/preference curves and penalizes weak-link misses", () => {
  const defs = {
    warm_weather: { label: "Warm Weather", type: "preference" },
    safety: { label: "Safety", type: "maximize" },
  };
  const prefs = {
    warm_weather: { value: 8, importance: 10 },
    safety: { value: 5, importance: 6 },
  };
  // Close match on both: warm d=2 -> exp(-(2/4.2)^2)=0.797, safety 9 -> 0.9^1.35=0.867
  const good = scoreMetrics({ warm_weather: 6, safety: 9 }, defs, prefs);
  assert.equal(good.score, 82);
  assert.equal(good.breakdown.length, 2);
  assert.equal(good.breakdown[0].key, "safety");

  // Severe miss on High priority drags score well below old linear average (which gave ~59%)
  const miss = scoreMetrics({ warm_weather: 1, safety: 10 }, defs, prefs);
  assert.ok(miss.score < 40, `expected strong weak-link drag (<40), got ${miss.score}`);
});

test("distance & home proximity helpers compute realistic flights and scores", () => {
  // Warsaw (52.23, 21.01) -> Lisbon (38.73, -9.15) ≈ 2,750 km, ~3.9h flight, ~2h tz diff
  const km = haversineKm(52.23, 21.01, 38.73, -9.15);
  assert.ok(km > 2500 && km < 3000, `Warsaw-Lisbon km=${km}`);
  const hrs = estimateFlightHours(km);
  assert.ok(hrs >= 3.5 && hrs <= 4.3, `flight hours=${hrs}`);
  assert.equal(estimateTimezoneDiff(21.01, -9.15), 2);
  assert.equal(proximityScore(0), 10);
  assert.ok(proximityScore(1500) > 7 && proximityScore(1500) < 8);
  assert.ok(proximityScore(14000) < 1);

  const pl = { id: "poland", name: "Poland", coords: [52.23, 21.01], metrics: { safety: 8 } };
  const pt = { id: "portugal", name: "Portugal", coords: [38.73, -9.15], metrics: { safety: 9 } };
  const d = homeDistanceInfo(pt, pl);
  assert.equal(d.homeName, "Poland");
  assert.equal(countryMetrics(pt, pl).home_proximity, d.score);
  assert.ok(describeSource(pt, "home_proximity", null, pl).includes("flight from Poland"));
});

test("scoreMetrics handles all-off (100) vs requested-with-no-data (null)", () => {
  const defs = { safety: { label: "Safety", type: "maximize" } };
  assert.equal(scoreMetrics({}, defs, { safety: { value: 5, importance: 0 } }).score, 100);
  assert.equal(scoreMetrics({}, defs, { safety: { value: 5, importance: 10 } }).score, null);
});

test("rank orders descending by score, puts null scores last, and tie-breaks by name", () => {
  const defs = { safety: { label: "Safety", type: "maximize" } };
  const prefs = { safety: { value: 5, importance: 10 } };
  const items = [
    { name: "NoData", metrics: {} },
    { name: "Beta", metrics: { safety: 8 } },
    { name: "Alpha", metrics: { safety: 8 } },
    { name: "Top", metrics: { safety: 9 } },
  ];
  const ranked = rank(items, x => x.metrics, defs, prefs);
  assert.deepEqual(ranked.map(r => r.item.name), ["Top", "Alpha", "Beta", "NoData"]);
  assert.equal(ranked[3].score, null);
});

test("helpers: matchClass, scoreText, escapeHTML, resolveCountry", () => {
  assert.equal(matchClass(null), "match-none");
  assert.equal(matchClass(75), "match-high");
  assert.equal(matchClass(50), "match-medium");
  assert.equal(matchClass(49), "match-low");
  assert.equal(scoreText(null), "n/a");
  assert.equal(scoreText(82), "82%");
  assert.equal(escapeHTML(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");

  const templates = { t1: { label: "Region", summary: "Tpl", metrics: { safety: 7 } } };
  const resolved = resolveCountry({ id: "x", name: "X", quality: "template", template: "t1" }, templates);
  assert.equal(resolved.templateLabel, "Region");
  assert.equal(resolved.summary, "Tpl");
});

test("readHashState / writeHashState round-trip and reject malformed empty targets", () => {
  const origLocation = globalThis.location;
  const origHistory = globalThis.history;
  try {
    let savedHash = "";
    globalThis.history = {
      replaceState(_s, _t, url) {
        savedHash = url;
        globalThis.location = { hash: url };
      },
    };
    globalThis.location = { hash: "" };

    const defs = {
      warm_weather: { label: "Warm", type: "preference" },
      safety: { label: "Safety", type: "maximize" },
    };
    writeHashState(defs, {
      warm_weather: { value: 7, importance: 6 },
      safety: { value: 5, importance: 10 },
    }, { sel: "portugal", v: "details" });

    assert.ok(savedHash.startsWith("#w="));
    const parsed = readHashState(defs);
    assert.deepEqual(parsed.prefs.warm_weather, { importance: 6, value: 7 });
    assert.deepEqual(parsed.prefs.safety, { importance: 10 });
    assert.equal(parsed.params.get("sel"), "portugal");
    assert.equal(parsed.params.get("v"), "details");

    // Empty trailing dot must NOT coerce "" to 0
    globalThis.location = { hash: "#w=warm_weather.6.,safety.99" };
    const malformed = readHashState(defs);
    assert.deepEqual(malformed.prefs.warm_weather, { importance: 6 });
    assert.deepEqual(malformed.prefs.safety, { importance: 0 });
  } finally {
    globalThis.location = origLocation;
    globalThis.history = origHistory;
  }
});

test("metrics.js: inversion, withIndicators overlay, describeSource, section consistency", () => {
  const sectionIds = new Set(METRIC_SECTIONS.map(s => s.id));
  for (const [key, def] of Object.entries(METRICS)) {
    assert.ok(sectionIds.has(def.section), `${key} has valid section`);
    assert.ok(def.desc && def.info, `${key} has desc and info`);
    if (def.advanced) assert.equal(ADVANCED_METRIC_SECTIONS[key], `toggle-${def.section}`);
  }
  const inverted = countryMetrics({ metrics: { visa_difficulty: 3, english_barrier: 2, bureaucracy_difficulty: 4, safety: 9 } });
  assert.equal(inverted.visa_difficulty, 7);
  assert.equal(inverted.english_barrier, 8);
  assert.equal(inverted.bureaucracy_difficulty, 6);
  assert.equal(inverted.safety, 9);
  assert.equal(INVERTED.length, 3);

  const ind = {
    meta: { metrics: { safety: { source: "World Bank, WDI", shortSource: "WB", unit: "per 100k" }, english_barrier: { source: "EF EPI", shortSource: "EF", unit: "score" } } },
    countries: {
      usa: {
        metrics: {
          safety: { raw: 5.76, year: 2023, score: 5.1 },
          english_barrier: { raw: null, year: 2026, score: 0.0, source: "Native English", shortSource: "Native", note: "Primary English" },
        },
        facts: { population: { value: 340000000, year: 2025, source: "World Bank" } },
      },
    },
  };
  const enriched = withIndicators({ id: "usa", quality: "curated", metrics: { safety: 4, english_barrier: 0, pace_of_life: 8 } }, ind);
  assert.equal(enriched.metrics.safety, 5.1);
  assert.equal(describeSource(enriched, "safety", ind.meta), "World Bank, WDI 2023: 5.76 per 100k");
  assert.equal(describeSource(enriched, "english_barrier", ind.meta), "Native English (2026): Primary English");
  assert.equal(describeSource(enriched, "pace_of_life", ind.meta), "Hand-made estimate (~2026)");
  assert.equal(formatNumber(123456), "123,456");
  assert.equal(formatNumber(0.724), "0.72");
  assert.equal(formatPopShort(37036204), "37.0M");
  assert.equal(formatPopShort(1354892), "1.35M");
  assert.equal(formatPopShort(216000), "216k");
});

test("suggestWhatIfs and countryBottleneck surface real counterfactual gains", () => {
  const defs = {
    largest_city_scale: { label: "Largest City Size", type: "preference" },
    safety: { label: "Safety", type: "maximize" },
    air_quality: { label: "Air Quality", type: "maximize" },
    warm_weather: { label: "Warm Weather", type: "preference" },
  };
  const items = [
    { id: "finland", name: "Finland", metrics: { largest_city_scale: 5.7, safety: 9.0, air_quality: 9.8, warm_weather: 2.0 } },
    { id: "mega", name: "MegaCity", metrics: { largest_city_scale: 10.0, safety: 6.0, air_quality: 5.5, warm_weather: 7.0 } },
    { id: "mid", name: "MidLand", metrics: { largest_city_scale: 7.5, safety: 7.5, air_quality: 7.0, warm_weather: 8.5 } },
  ];
  const prefs = {
    largest_city_scale: { value: 10, importance: 10 },
    safety: { value: 5, importance: 10 },
    air_quality: { value: 5, importance: 10 },
    warm_weather: { value: 5, importance: 0 },
  };
  const ranked = rank(items, x => x.metrics, defs, prefs);
  const fin = ranked.find(r => r.item.id === "finland");

  // Finland is held back specifically by largest_city_scale
  const bn = countryBottleneck(fin.item.metrics, defs, prefs, fin.score);
  assert.ok(bn, "expected a bottleneck for Finland");
  assert.equal(bn.key, "largest_city_scale");
  assert.ok(bn.withoutScore > fin.score + 10, `expected big lift without city constraint: ${bn.withoutScore} vs ${fin.score}`);

  // Counterfactual suggestions should detect relaxing or nudging largest_city_scale unlocks a much higher match
  const suggestions = suggestWhatIfs(items, x => x.metrics, defs, prefs, ranked);
  assert.ok(suggestions.length >= 1, "expected at least one What-If suggestion");
  assert.ok(suggestions.some(s => s.key === "largest_city_scale" && (s.kind === "relax" || s.kind === "nudge")));
});
