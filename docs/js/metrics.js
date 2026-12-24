/*
 * Country metric definitions and data loading shared by the country page, map, data table
 * and university page.
 * type: "preference" = closest to your target wins, "maximize" = higher is better.
 */
import { loadJSON, resolveCountry } from "./engine.js";

export const METRICS = {
  warm_weather: { label: "Warm Weather (mean temp)", type: "preference" },
  seasonal_variety: { label: "Seasonal Variety (temp swing)", type: "preference" },
  nature_mountains: { label: "Mountains & Elevation", type: "maximize" },
  nature_lakes_rivers: { label: "Freshwater Resources (internal)", type: "maximize" },
  nature_sea_beaches: { label: "Coastline & Sea Access", type: "maximize" },
  nature_forests_greenery: { label: "Forest Cover", type: "maximize" },
  humidity_level: { label: "Humidity Level", type: "preference" },
  air_quality: { label: "Air Quality (PM2.5)", type: "maximize" },
  sunshine_hours: { label: "Sunshine Hours (ERA5)", type: "maximize" },
  cost_of_living: { label: "Cost of Living (price level)", type: "preference" },
  housing_affordability: { label: "Housing & Utilities Cost (ICP)", type: "maximize" },
  tax_burden: { label: "Tax Revenue (% GDP)", type: "preference" },
  visa_difficulty: { label: "Visa & Residency Ease", type: "maximize" },
  childcare_education_cost: { label: "Public Education Spending (% GDP)", type: "maximize" },
  dining_food_cost: { label: "Dining & Restaurant Cost (ICP)", type: "maximize" },
  pace_of_life: { label: "Pace of Life", type: "preference" },
  safety: { label: "Safety (low homicide rate)", type: "maximize" },
  healthcare_quality: { label: "Health (life expectancy)", type: "maximize" },
  english_barrier: { label: "English Proficiency (EF EPI)", type: "maximize" },
  social_tolerance: { label: "Civil Liberties & Rights (V-Dem)", type: "maximize" },
  bureaucracy_difficulty: { label: "Government Effectiveness (WGI)", type: "maximize" },
  foreigner_friendliness: { label: "Friendliness to Foreigners", type: "maximize" },
  walkability_transit: { label: "Walkability & Public Transit", type: "maximize" },
  internet_speed: { label: "Internet Access", type: "maximize" },
  work_culture: { label: "Work Hours (ILO weekly avg)", type: "preference" },
  road_quality: { label: "Transport Infrastructure (LPI)", type: "maximize" },
  local_job_market: { label: "Income Level (GDP per capita)", type: "maximize" },
  phd_stipend_ppp: { label: "PhD Stipend Value (PPP)", type: "maximize" },
  academic_satisfaction: { label: "Academic & Research Satisfaction", type: "maximize" },
  happiness_index: { label: "Happiness (World Happiness Report)", type: "maximize" },
  ease_of_doing_business: { label: "Regulatory Quality (WGI)", type: "maximize" },
  childcare_quality: { label: "Child Health & Schooling (HCI)", type: "maximize" },
};

// The data stores these as DIFFICULTY (high = worse) but the UI labels/maximizes them as EASE.
export const INVERTED = ["visa_difficulty", "english_barrier", "bureaucracy_difficulty"];

export function countryMetrics(country) {
  const m = { ...country.metrics };
  for (const key of INVERTED) if (m[key] != null) m[key] = 10 - m[key];
  return m;
}

// Loads countries.json and overlays real public indicators from indicators.json.
// Every country gets `sources[key]`:
//   { kind: "data", source, shortSource, year, raw, note?, sourceUrl?, estimate } for real data, or
//   { kind: "estimate" | "template" } for hand-made/template numbers.
// If indicators.json fails to load, the site still works on fallback estimates alone.
export async function loadCountryData() {
  const [data, ind] = await Promise.all([
    loadJSON("data/countries.json"),
    loadJSON("data/indicators.json").catch(err => {
      console.warn("Open indicator data unavailable, using estimates only:", err);
      return null;
    }),
  ]);
  const countries = data.countries.map(raw => withIndicators(resolveCountry(raw, data.templates), ind));
  return { meta: data.meta, templates: data.templates, indicators: ind ? ind.meta : null, countries };
}

function withIndicators(country, ind) {
  const real = ind?.countries[country.id];
  const metaMetrics = ind?.meta?.metrics || {};
  const kind = country.quality === "template" ? "template" : "estimate";
  const metrics = { ...country.metrics };
  const sources = Object.fromEntries(Object.keys(metrics).map(key => [key, { kind }]));
  for (const [key, v] of Object.entries(real?.metrics || {})) {
    const m = metaMetrics[key] || {};
    sources[key] = {
      kind: "data",
      source: v.source || m.source || "Open data",
      shortSource: v.shortSource || m.shortSource || "DATA",
      sourceUrl: v.sourceUrl || m.sourceUrl || "",
      year: v.year,
      raw: v.raw,
      note: v.note || "",
      estimate: metrics[key],
    };
    metrics[key] = v.score;
  }
  return { ...country, metrics, sources, indicatorFacts: real?.facts || {} };
}

// Short provenance text for one metric of one country, e.g. "World Bank, WDI 2023: 0.72 per 100k".
export function describeSource(country, key, indicatorsMeta) {
  const src = country.sources?.[key];
  if (!src) return "No data";
  if (src.kind === "data") {
    if (src.raw == null) {
      return src.note ? `${src.source} (${src.year}): ${src.note}` : `${src.source} (${src.year})`;
    }
    const unit = indicatorsMeta?.metrics?.[key]?.unit || "";
    return `${src.source} ${src.year}: ${formatNumber(src.raw)} ${unit}`.trim();
  }
  return src.kind === "template" ? `Template estimate ("${country.templateLabel}")` : "Hand-made estimate (~2026)";
}

export function formatNumber(n) {
  if (Math.abs(n) >= 1000) return Math.round(n).toLocaleString("en-US");
  return String(Math.round(n * 100) / 100);
}
