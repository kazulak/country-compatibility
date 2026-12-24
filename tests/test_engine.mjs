// Zero-dependency Node ESM unit tests for docs/js/engine.js and docs/js/metrics.js.
// Run: node --test tests/test_engine.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  scoreMetrics, rank, escapeHTML, matchClass, scoreText,
  resolveCountry, readHashState, writeHashState,
} from "../docs/js/engine.js";
import {
  METRICS, METRIC_SECTIONS, ADVANCED_METRIC_SECTIONS, INVERTED,
  countryMetrics, withIndicators, describeSource, formatNumber, formatPopShort,
} from "../docs/js/metrics.js";

test("scoreMetrics computes maximize and preference weighted averages accurately", () => {
  const defs = {
    warm_weather: { label: "Warm Weather", type: "preference" },
    safety: { label: "Safety", type: "maximize" },
  };
  const prefs = {
    warm_weather: { value: 8, importance: 10 },
    safety: { value: 5, importance: 6 },
  };
  // Worked example from about.html: (0.8*10 + 0.9*6) / 16 = 83.75 -> 84
  const res = scoreMetrics({ warm_weather: 6, safety: 9 }, defs, prefs);
  assert.equal(res.score, 84);
  assert.equal(res.breakdown.length, 2);
  assert.equal(res.breakdown[0].key, "safety");
  assert.equal(res.breakdown[0].metricScore, 90);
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
