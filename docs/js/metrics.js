/*
 * Single source of truth for country metric definitions, form sections, and data loading.
 * Shared by the country page, map, data table, and about page.
 * type: "preference" = closest to your target wins, "maximize" = higher is better.
 */
import {
  loadJSON, resolveCountry, haversineKm, estimateFlightHours, estimateTimezoneDiff, proximityScore,
} from "./engine.js";

export const METRIC_SECTIONS = [
  { id: "city_space", title: "Location, City & Space", toggleTitle: "Distance from home, city size, and open space metrics" },
  { id: "climate_nature", title: "Climate & Nature", toggleTitle: "Climate and nature metrics" },
  { id: "cost_visas", title: "Cost & Visas", toggleTitle: "Financial and visa metrics" },
  { id: "society_lifestyle", title: "Society & Lifestyle", toggleTitle: "Social and lifestyle metrics" },
  { id: "infrastructure_work", title: "Infrastructure & Work", toggleTitle: "Infrastructure and work metrics" },
  { id: "academia_research", title: "Academia & Research", toggleTitle: "Academia and research metrics" },
];

export const METRICS = {
  // Location, City & Space
  home_proximity: {
    label: "Close to Family / Home",
    type: "maximize",
    section: "city_space",
    advanced: false,
    computed: true,
    desc: "Shorter flights & easier holiday visits",
    defaultImportance: 0,
    info: "Computed from great-circle distance between your selected Family/Home country's capital and each destination (~1.5h flight = 9+, ~3h = 7, ~6h = 4, 12h+ < 1.5). Pick your Home country first.",
  },
  largest_city_scale: {
    label: "Largest City Size (metro pop.)",
    type: "preference",
    section: "city_space",
    advanced: false,
    desc: "0 = Small (<100k), 5 = ~1M, 10 = Megacity (10M+)",
    defaultTarget: 5,
    defaultImportance: 0,
    info: "Largest urban agglomeration population (World Bank EN.URB.LCTY + verified capital/metro stats; log scale: 100k = 0, 1M = 5, 10M+ = 10). Set high if you want a global megacity like Tokyo or London; set low for smaller cities like Helsinki or Ljubljana.",
  },
  countryside_space: {
    label: "Open Space & Countryside (low density)",
    type: "preference",
    section: "city_space",
    advanced: false,
    desc: "0 = Dense city-state, 10 = Vast countryside",
    defaultTarget: 5,
    defaultImportance: 0,
    info: "Derived from national population density (World Bank EN.POP.DNST; log scale: 3 people/km² = 10 vast open space, 3,000+/km² = 0 ultra-dense city-state). High scores match spacious countryside countries like Finland, Norway, Canada, and Iceland.",
  },

  // Climate & Nature
  warm_weather: {
    label: "Warm Weather (mean temp)",
    type: "preference",
    section: "climate_nature",
    advanced: false,
    desc: "0 = Cold, 10 = Hot",
    defaultTarget: 6,
    defaultImportance: 6,
    info: "Open-Meteo ERA5 5-year mean annual temperature at the country's capital (0°C = 0, 28°C+ = 10). Regional climates within large countries vary widely.",
  },
  seasonal_variety: {
    label: "Seasonal Variety (temp swing)",
    type: "preference",
    section: "climate_nature",
    advanced: false,
    desc: "0 = Constant, 10 = 4 Seasons",
    defaultTarget: 5,
    defaultImportance: 0,
    info: "Open-Meteo ERA5 temperature swing between warmest and coldest month at the capital (2°C = 0, 28°C+ = 10).",
  },
  nature_mountains: {
    label: "Mountains & Elevation",
    type: "maximize",
    section: "climate_nature",
    advanced: false,
    desc: "Highest & mean elevation",
    defaultImportance: 0,
    info: "CIA World Factbook highest and mean elevation blend (highest scores in Nepal, Chile, Switzerland, Austria; 0 in flat island/desert states).",
  },
  nature_lakes_rivers: {
    label: "Freshwater Resources (internal)",
    type: "maximize",
    section: "climate_nature",
    advanced: false,
    desc: "Renewable water per capita",
    defaultImportance: 0,
    info: "World Bank renewable internal freshwater resources per capita (m³/person). Counts internal flows only, undercounting transboundary rivers like the Rhine or Nile.",
  },
  nature_sea_beaches: {
    label: "Coastline & Sea Access",
    type: "maximize",
    section: "climate_nature",
    advanced: false,
    desc: "Maritime coastline & density",
    defaultImportance: 0,
    info: "CIA World Factbook maritime coastline length and coastal density (0 for landlocked countries). Measures sea access, not warm swimming beaches.",
  },
  nature_forests_greenery: {
    label: "Forest Cover",
    type: "maximize",
    section: "climate_nature",
    advanced: false,
    desc: "Share of land forested",
    defaultImportance: 0,
    info: "World Bank forest area as a share of land. Counts forest only, not parks, lakes, mountains or other nature.",
  },
  humidity_level: {
    label: "Humidity Level",
    type: "preference",
    section: "climate_nature",
    advanced: true,
    desc: "0 = Very Dry, 10 = Tropical/Wet",
    defaultTarget: 5,
    defaultImportance: 0,
    info: "Open-Meteo ERA5 5-year mean annual relative humidity at the capital (30% = 0, 85%+ = 10).",
  },
  air_quality: {
    label: "Air Quality (PM2.5)",
    type: "maximize",
    section: "climate_nature",
    advanced: true,
    desc: "Low PM2.5 pollution",
    defaultImportance: 0,
    info: "World Bank national average PM2.5 exposure (modelled). Lower is cleaner, but city and seasonal air can differ a lot from the national average.",
  },
  sunshine_hours: {
    label: "Sunshine Hours (ERA5)",
    type: "maximize",
    section: "climate_nature",
    advanced: true,
    desc: "Sunlight, blue skies",
    defaultImportance: 0,
    info: "Open-Meteo ERA5 5-year mean annual sunshine duration at the capital (ERA5-calibrated scale: 2,200 h/yr = 0, 4,000 h/yr = 10).",
  },

  // Cost & Visas
  cost_of_living: {
    label: "Cost of Living (price level)",
    type: "preference",
    section: "cost_visas",
    advanced: false,
    desc: "0 = Cheap, 10 = Expensive",
    defaultTarget: 4,
    defaultImportance: 6,
    info: "World Bank price level ratio (economy-wide). Your budget profile: high matches expensive countries. It does not capture expat rents in expensive cities (e.g. Singapore).",
  },
  housing_affordability: {
    label: "Housing & Utilities Cost (ICP)",
    type: "maximize",
    section: "cost_visas",
    advanced: false,
    desc: "Lower USD housing price level",
    defaultImportance: 0,
    info: "World Bank ICP 2021 housing and utilities price level index (market USD). Higher score = cheaper in USD; does not measure local rent-to-income ratios.",
  },
  tax_burden: {
    label: "Tax Revenue (% GDP)",
    type: "preference",
    section: "cost_visas",
    advanced: false,
    desc: "0 = Low tax, 10 = High tax",
    defaultTarget: 5,
    defaultImportance: 0,
    info: "UNU-WIDER Government Revenue Dataset (via OWID): total tax plus social contributions as % of GDP (0% = 0, 45%+ = 10). Macro average, not individual tax brackets.",
  },
  visa_difficulty: {
    label: "Visa & Residency Ease",
    type: "maximize",
    section: "cost_visas",
    advanced: false,
    desc: "Relocation ease, nomad visas",
    defaultImportance: 0,
    info: "Subjective estimate of welcoming residency paths (e.g. Digital Nomad visas, passive income, or skilled tracks) rather than restricted borders.",
  },
  childcare_education_cost: {
    label: "Public Education Spending (% GDP)",
    type: "maximize",
    section: "cost_visas",
    advanced: true,
    desc: "Gov. education spending / GDP",
    defaultImportance: 0,
    info: "World Bank government expenditure on education (% of GDP, 1% = 0, 7%+ = 10). Measures public funding share, not out-of-pocket private childcare or tuition fees.",
  },
  dining_food_cost: {
    label: "Dining & Restaurant Cost (ICP)",
    type: "maximize",
    section: "cost_visas",
    advanced: true,
    desc: "Lower USD dining price level",
    defaultImportance: 0,
    info: "World Bank ICP 2021 Restaurants & Hotels price level index (market USD). Higher score = cheaper dining out in USD (highest in Vietnam, Thailand, Nigeria).",
  },
  childcare_quality: {
    label: "Child Health & Schooling (HCI)",
    type: "maximize",
    section: "cost_visas",
    advanced: true,
    desc: "World Bank Human Capital Index",
    defaultImportance: 0,
    info: "World Bank Human Capital Index (0.35 = 0, 0.85+ = 10), combining early childhood health survival and learning-adjusted years of schooling.",
  },

  // Society & Lifestyle
  pace_of_life: {
    label: "Pace of Life",
    type: "preference",
    section: "society_lifestyle",
    advanced: false,
    desc: "0 = Relaxed, 10 = Fast/Hustle",
    defaultTarget: 4,
    defaultImportance: 0,
    info: "Subjective estimate of cultural tempo. Lower scores match laid-back cultures (Spain/Portugal/Costa Rica); higher scores match fast-paced hubs (Singapore/Tokyo).",
  },
  safety: {
    label: "Safety (low homicide rate)",
    type: "maximize",
    section: "society_lifestyle",
    advanced: false,
    desc: "Low homicide rate",
    defaultImportance: 10,
    info: "World Bank homicide rate per 100k people. It counts homicides only, not war, terrorism or petty crime, and some data is old (Ukraine is 2021).",
  },
  healthcare_quality: {
    label: "Health (life expectancy)",
    type: "maximize",
    section: "society_lifestyle",
    advanced: false,
    desc: "Longer life expectancy",
    defaultImportance: 0,
    info: "World Bank life expectancy at birth. It is an outcome influenced by many factors, not a direct measure of healthcare quality.",
  },
  english_barrier: {
    label: "English Proficiency (EF EPI)",
    type: "maximize",
    section: "society_lifestyle",
    advanced: false,
    desc: "Getting by with only English",
    defaultImportance: 0,
    info: "EF English Proficiency Index 2026 (plus native English-speaking countries at 10/10). Falls back to hand-made estimate where EF EPI has no data.",
  },
  social_tolerance: {
    label: "Civil Liberties & Rights (V-Dem)",
    type: "maximize",
    section: "society_lifestyle",
    advanced: true,
    desc: "Freedoms & civil rights index",
    defaultImportance: 0,
    info: "V-Dem Human Rights / Civil Liberties Index (via OWID, 0–1 scaled to 0–10). Measures institutional freedoms and rights rather than everyday cultural attitudes.",
  },
  bureaucracy_difficulty: {
    label: "Government Effectiveness (WGI)",
    type: "maximize",
    section: "society_lifestyle",
    advanced: true,
    desc: "Public service & admin quality",
    defaultImportance: 0,
    info: "World Bank Worldwide Governance Indicators — Government Effectiveness (-2.5 to +2.5 scaled to 0–10 ease). Measures public administration quality, not specific expat paperwork.",
  },
  foreigner_friendliness: {
    label: "Friendliness to Foreigners",
    type: "maximize",
    section: "society_lifestyle",
    advanced: true,
    desc: "Hospitable, warm people",
    defaultImportance: 0,
    info: "Subjective estimate of welcoming social behavior towards foreigners (not taken from any global survey).",
  },
  happiness_index: {
    label: "Happiness (World Happiness Report)",
    type: "maximize",
    section: "society_lifestyle",
    advanced: true,
    desc: "Gallup Cantril life evaluation",
    defaultImportance: 0,
    info: "World Happiness Report 2026 (Gallup World Poll Cantril Ladder, 0–10 scale) via Our World in Data.",
  },

  // Infrastructure & Work
  walkability_transit: {
    label: "Walkability & Public Transit",
    type: "maximize",
    section: "infrastructure_work",
    advanced: false,
    desc: "Transit network, bike paths",
    defaultImportance: 0,
    info: "Subjective estimate of getting around easily without a car via rail, cycling paths, and public transit.",
  },
  internet_speed: {
    label: "Internet Access",
    type: "maximize",
    section: "infrastructure_work",
    advanced: false,
    desc: "Share of people online",
    defaultImportance: 0,
    info: "World Bank share of the population using the internet. This measures access, not connection speed or reliability.",
  },
  work_culture: {
    label: "Work Hours (ILO weekly avg)",
    type: "preference",
    section: "infrastructure_work",
    advanced: false,
    desc: "0 = Shorter hrs, 10 = Long hrs",
    defaultTarget: 4,
    defaultImportance: 0,
    info: "ILOSTAT mean weekly hours worked per employed person (25 h/wk = 0, 50 h/wk = 10). Includes part-time workers, so countries with high part-time rates score lower.",
  },
  road_quality: {
    label: "Transport Infrastructure (LPI)",
    type: "maximize",
    section: "infrastructure_work",
    advanced: true,
    desc: "World Bank LPI infrastructure",
    defaultImportance: 0,
    info: "World Bank Logistics Performance Index trade and transport infrastructure score (1.5 = 0, 4.5+ = 10).",
  },
  local_job_market: {
    label: "Income Level (GDP per capita)",
    type: "maximize",
    section: "infrastructure_work",
    advanced: true,
    desc: "GDP per capita",
    defaultImportance: 0,
    info: "World Bank GDP per capita (PPP). An economy-wide average, not the wages or job prospects for your own field.",
  },
  ease_of_doing_business: {
    label: "Regulatory Quality (WGI)",
    type: "maximize",
    section: "infrastructure_work",
    advanced: true,
    desc: "World Bank WGI regulatory score",
    defaultImportance: 0,
    info: "World Bank Worldwide Governance Indicators — Regulatory Quality (-2.5 to +2.5 scaled to 0–10), measuring government ability to formulate sound private-sector regulations.",
  },

  // Academia & Research
  phd_stipend_ppp: {
    label: "PhD Stipend Value (PPP)",
    type: "maximize",
    section: "academia_research",
    advanced: true,
    desc: "Adjusted for local living costs",
    defaultImportance: 0,
    info: "Rough estimate of doctoral stipends relative to purchasing power (higher in places like Switzerland, Norway, Netherlands).",
  },
  academic_satisfaction: {
    label: "Academic & Research Satisfaction",
    type: "maximize",
    section: "academia_research",
    advanced: true,
    desc: "Work-life balance, supervision",
    defaultImportance: 0,
    info: "Rough estimate of supervision quality, mental health, and research satisfaction. Not taken from any survey.",
  },
};

// Derived map: advanced metric key -> section toggle checkbox ID.
export const ADVANCED_METRIC_SECTIONS = Object.fromEntries(
  Object.entries(METRICS)
    .filter(([, def]) => def.advanced)
    .map(([key, def]) => [key, `toggle-${def.section}`])
);

// The data stores these as DIFFICULTY (high = worse) but the UI labels/maximizes them as EASE.
export const INVERTED = ["visa_difficulty", "english_barrier", "bureaucracy_difficulty"];

// Computes distance, flight hours, timezone delta, and 0-10 proximity score from homeCountry.
export function homeDistanceInfo(country, homeCountry) {
  if (!homeCountry || !country.coords || !homeCountry.coords) return null;
  if (country.id === homeCountry.id) {
    return { km: 0, flightHours: 0, tzDiff: 0, score: 10, homeName: homeCountry.name };
  }
  const km = haversineKm(homeCountry.coords[0], homeCountry.coords[1], country.coords[0], country.coords[1]);
  return {
    km,
    flightHours: estimateFlightHours(km),
    tzDiff: estimateTimezoneDiff(homeCountry.coords[1], country.coords[1]),
    score: proximityScore(km),
    homeName: homeCountry.name,
  };
}

export function countryMetrics(country, homeCountry = null) {
  const m = { ...country.metrics };
  for (const key of INVERTED) if (m[key] != null) m[key] = 10 - m[key];
  const dist = homeDistanceInfo(country, homeCountry);
  if (dist) m.home_proximity = dist.score;
  return m;
}

// Loads countries.json and overlays real public indicators from indicators.json.
// Every country gets `sources[key]`:
//   { kind: "data", source, shortSource, year, raw, note?, cityName?, sourceUrl?, estimate } for real data, or
//   { kind: "estimate" | "template" } for hand-made/template numbers.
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

export function withIndicators(country, ind) {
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
      cityName: v.cityName || "",
      estimate: metrics[key],
    };
    metrics[key] = v.score;
  }
  return { ...country, metrics, sources, indicatorFacts: real?.facts || {} };
}

export function formatPopShort(n) {
  if (n == null) return "";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 1 : 2)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(Math.round(n));
}

// Short provenance text for one metric of one country, e.g. "World Bank, WDI 2023: 0.72 per 100k".
export function describeSource(country, key, indicatorsMeta, homeCountry = null) {
  if (key === "home_proximity") {
    const d = homeDistanceInfo(country, homeCountry);
    if (!d) return "Pick a Family/Home country to score proximity";
    if (d.km === 0) return `Your Family / Home country (${d.homeName})`;
    const tz = d.tzDiff === 0 ? "same time zone" : `±${d.tzDiff}h time diff`;
    return `~${d.flightHours}h flight from ${d.homeName} (${formatNumber(d.km)} km, ${tz})`;
  }
  const src = country.sources?.[key];
  if (!src) return "No data";
  if (src.kind === "data") {
    if (src.raw == null) {
      return src.note ? `${src.source} (${src.year}): ${src.note}` : `${src.source} (${src.year})`;
    }
    if (key === "largest_city_scale") {
      const prefix = src.cityName ? `${src.cityName}: ` : "";
      return `${src.source} ${src.year}: ${prefix}${formatPopShort(src.raw)}`;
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
