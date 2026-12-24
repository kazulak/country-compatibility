/**
 * Country Compass - Map-first UI controller.
 * Features:
 *  - One-click Vibe presets, Living Setting chips (City vs. Countryside), Quick Priority chips
 *  - Interactive World Map with 9 one-click Explorer Lenses (Match %, Largest City, Open Space, Temp, Cost, etc.)
 *  - Surprise Me country spotlight, Side-by-Side 3-Country Comparison, Persona Quiz
 *  - Spacious 2-column Fine-Tune modal for all 34 metrics with category tabs, search, and live top-3 preview
 */
import {
  scoreMetrics, rank, suggestWhatIfs, countryBottleneck,
  escapeHTML, matchClass, scoreText, debounce,
  readHashState, writeHashState, setupCopyLink, reloadOnExternalHashChange,
} from "./engine.js?v=2";
import {
  METRIC_SECTIONS, METRICS,
  countryMetrics, homeDistanceInfo, loadCountryData, describeSource, formatNumber, formatPopShort,
} from "./metrics.js?v=2";
import { createWorldMap } from "./map.js?v=3";

const IMPORTANCE_LEVELS = [["0", "Off"], ["3", "Low"], ["6", "Med"], ["10", "High"]];
const PAGE_SIZE = 15;
const MAX_COMPARE = 3;
const REPO = "https://github.com/kazulak/country-compatibility";

const PERSONA_LABELS = {
  phd: "🎓 PhD / Academic Perspective",
  family: "🏡 Family Perspective",
  entrepreneur: "💼 Business Perspective",
  nomad: "💻 Digital Nomad Perspective",
};

// Vibe presets: only turn ON the metrics that define the vibe (everything else stays Off so scoring is crisp).
const PERSONA_PRESETS = {
  custom: {},
  warm_budget: {
    warm_weather: { importance: 10, value: 8 },
    cost_of_living: { importance: 10, value: 2 },
    sunshine_hours: { importance: 6 },
    dining_food_cost: { importance: 6 },
    safety: { importance: 6 },
  },
  megacity: {
    largest_city_scale: { importance: 10, value: 10 },
    walkability_transit: { importance: 10 },
    local_job_market: { importance: 6 },
    internet_speed: { importance: 6 },
    safety: { importance: 6 },
  },
  countryside: {
    countryside_space: { importance: 10, value: 9 },
    largest_city_scale: { importance: 6, value: 3 },
    nature_forests_greenery: { importance: 6 },
    nature_mountains: { importance: 6 },
    air_quality: { importance: 10 },
    safety: { importance: 6 },
  },
  safe_happy: {
    safety: { importance: 10 },
    happiness_index: { importance: 10 },
    healthcare_quality: { importance: 10 },
    social_tolerance: { importance: 6 },
    air_quality: { importance: 6 },
  },
  nomad: {
    internet_speed: { importance: 10 },
    cost_of_living: { importance: 10, value: 3 },
    dining_food_cost: { importance: 6 },
    visa_difficulty: { importance: 10 },
    english_barrier: { importance: 6 },
    safety: { importance: 6 },
  },
  family: {
    safety: { importance: 10 },
    healthcare_quality: { importance: 10 },
    childcare_quality: { importance: 10 },
    childcare_education_cost: { importance: 6 },
    happiness_index: { importance: 6 },
    air_quality: { importance: 6 },
    cost_of_living: { importance: 6, value: 5 },
  },
  phd: {
    phd_stipend_ppp: { importance: 10 },
    academic_satisfaction: { importance: 10 },
    cost_of_living: { importance: 6, value: 4 },
    internet_speed: { importance: 6 },
    safety: { importance: 6 },
  },
  entrepreneur: {
    ease_of_doing_business: { importance: 10 },
    bureaucracy_difficulty: { importance: 10 },
    tax_burden: { importance: 10, value: 2 },
    internet_speed: { importance: 6 },
    local_job_market: { importance: 6 },
  },
};

// One-click Living Setting chips (adjusts largest_city_scale + countryside_space)
const SETTING_PROFILES = {
  any: { largest_city_scale: { importance: 0, value: 5 }, countryside_space: { importance: 0, value: 5 } },
  megacity: { largest_city_scale: { importance: 10, value: 10 }, countryside_space: { importance: 0, value: 2 } },
  midsize: { largest_city_scale: { importance: 10, value: 6 }, countryside_space: { importance: 6, value: 5 } },
  countryside: { largest_city_scale: { importance: 6, value: 2 }, countryside_space: { importance: 10, value: 9 } },
};

// One-click Quick Priority chips (toggle a simple metric on/off)
const QUICK_CHIPS = {
  warm: { key: "warm_weather", on: { importance: 10, value: 8 } },
  affordable: { key: "cost_of_living", on: { importance: 10, value: 2 } },
  safe: { key: "safety", on: { importance: 10 } },
  english: { key: "english_barrier", on: { importance: 10 } },
  nature: { key: "nature_mountains", on: { importance: 6 }, extra: [["nature_forests_greenery", null, 6]] },
};

// Interactive World Map Lenses
const MAP_LENSES = [
  { id: "match", label: "🎯 Match %", title: "Match %", min: 20, max: 95, ticks: ["20%", "58%", "95%"] },
  { id: "home_proximity", label: "✈️ Flight from Home", title: "Proximity to Home", min: 0, max: 10, ticks: ["14h+ flight", "~5h flight", "Nearby"] },
  { id: "largest_city_scale", label: "🏙️ Largest City", title: "Largest Metro", min: 0, max: 10, ticks: ["<100k", "1M", "10M+"] },
  { id: "countryside_space", label: "🌿 Open Space", title: "Open Space (low density)", min: 0, max: 10, ticks: ["Dense", "100/km²", "Spacious"] },
  { id: "warm_weather", label: "🌡️ Temp", title: "Avg Temp (capital)", min: 0, max: 10, ticks: ["0°C", "14°C", "28°C+"] },
  { id: "cost_of_living", label: "💰 Cost", title: "Price Level vs US", min: 0, max: 10, ticks: ["0.2× US", "0.5× US", "1.2×+"] },
  { id: "safety", label: "🛡️ Safety", title: "Safety (low homicide)", min: 0, max: 10, ticks: ["Low", "Med", "Very high"] },
  { id: "happiness_index", label: "😊 Happiness", title: "Happiness (WHR)", min: 3, max: 8, ticks: ["3.0", "5.5", "8.0"] },
  { id: "sunshine_hours", label: "☀️ Sunshine", title: "Sunshine (ERA5)", min: 0, max: 10, ticks: ["Cloudy", "Moderate", "Sunny"] },
  { id: "english_barrier", label: "🇬🇧 English", title: "English Proficiency", min: 0, max: 10, ticks: ["Low", "Moderate", "Fluent"] },
];

// ---------- State & DOM ----------
let allCountries = [];
let meta = {};
let indicators = null;
let rankings = [];
let activeId = null;
let visibleCount = PAGE_SIZE;
let activePersona = "custom";
let compareIds = [];
let activeTab = "map";
let activeLensId = "match";
let activeTuneCategory = "all";
let homeCountryId = "";
let undoPrefsSnapshot = null;

const $ = (id) => document.getElementById(id);
const form = $("preferences-form");
const resultsList = $("results-list");
const resultsCount = $("results-count");
const standoutInsight = $("standout-insight");
const mapPane = $("map-pane");
const mapView = $("map-view");
const detailsView = $("details-view");
const compareView = $("compare-view");
const spotlightBar = $("spotlight-bar");
const homeCountrySelect = $("home-country");
const homeProxChip = $("home-prox-chip");
const searchInput = $("search-country");
const scoreFilter = $("filter-score");
const regionFilter = $("filter-region");
const safeOnlyFilter = $("filter-safe-only");
const coastalFilter = $("filter-coastal");
const includeTemplates = $("include-templates");
const tuneModal = $("tune-modal");
const tuneSearch = $("tune-search");
const tuneActiveOnly = $("tune-active-only");

const qualityBadge = (c) => c.quality === "template"
  ? `<span class="quality-badge template">Template</span>`
  : `<span class="quality-badge">Curated</span>`;

// ---------- Build spacious Fine-Tune modal controls from METRICS ----------
function metricControlHTML(key, def) {
  const isPref = def.type === "preference";
  const target = def.defaultTarget ?? 5;
  const imp = String(def.defaultImportance ?? 0);
  const pillStyle = isPref ? "" : ' style="flex: 1;"';
  const pills = IMPORTANCE_LEVELS.map(([val, text]) => `
    <input type="radio" id="imp-${key}-${val}" name="imp-${key}" value="${val}"${val === imp ? " checked" : ""}>
    <label for="imp-${key}-${val}" class="importance-pill"${pillStyle}>${text}</label>`).join("");
  const slider = isPref ? `
    <div class="slider-container">
      <input type="range" id="pref-${key}" min="0" max="10" value="${target}" aria-labelledby="label-${key}">
      <span class="slider-val" id="val-${key}">${target}</span>
    </div>` : "";
  return `
    <div class="preference-item tune-card" data-metric="${key}" data-section="${def.section}">
      <div class="pref-label-row">
        <span class="pref-name" id="label-${key}">
          ${escapeHTML(def.label)}
          <button type="button" class="info-btn" data-info="${key}" aria-label="About ${escapeHTML(def.label)}" aria-expanded="false">i</button>
        </span>
        <span class="pref-desc">${escapeHTML(def.desc || "")}</span>
      </div>
      <div class="metric-info-box" id="info-${key}" hidden>${escapeHTML(def.info || "")}</div>
      <div class="pref-controls">
        ${slider}
        <div class="importance-select"${isPref ? "" : ' style="width: 100%;"'}>${pills}</div>
      </div>
    </div>`;
}

function buildPreferenceForm() {
  const entries = Object.entries(METRICS);
  form.innerHTML = METRIC_SECTIONS.map(sec => {
    const items = entries.filter(([, d]) => d.section === sec.id);
    return `
      <section class="tune-section" data-section="${sec.id}">
        <h3 class="tune-section-title">${escapeHTML(sec.title)}</h3>
        <div class="tune-grid">
          ${items.map(([k, d]) => metricControlHTML(k, d)).join("")}
        </div>
      </section>`;
  }).join("");

  const catBar = $("tune-category-tabs");
  catBar.innerHTML = [
    `<button type="button" class="tune-cat-btn active" data-cat="all" aria-pressed="true">All (${entries.length})</button>`,
    ...METRIC_SECTIONS.map(sec => {
      const count = entries.filter(([, d]) => d.section === sec.id).length;
      return `<button type="button" class="tune-cat-btn" data-cat="${sec.id}" aria-pressed="false">${escapeHTML(sec.title)} (${count})</button>`;
    }),
  ].join("");

  catBar.querySelectorAll(".tune-cat-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      activeTuneCategory = btn.dataset.cat;
      catBar.querySelectorAll(".tune-cat-btn").forEach(b => {
        const on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", String(on));
      });
      filterTuneCards();
    });
  });
}

function filterTuneCards() {
  const q = tuneSearch.value.trim().toLowerCase();
  const activeOnly = tuneActiveOnly.checked;
  const prefs = getPreferences();
  form.querySelectorAll(".tune-section").forEach(secEl => {
    const secId = secEl.dataset.section;
    const catMatch = activeTuneCategory === "all" || activeTuneCategory === secId;
    let visibleInSection = 0;
    secEl.querySelectorAll(".tune-card").forEach(card => {
      const key = card.dataset.metric;
      const def = METRICS[key];
      const textMatch = !q || def.label.toLowerCase().includes(q) || (def.desc || "").toLowerCase().includes(q) || (def.info || "").toLowerCase().includes(q);
      const impMatch = !activeOnly || (prefs[key]?.importance || 0) > 0;
      const show = catMatch && textMatch && impMatch;
      card.hidden = !show;
      card.classList.toggle("is-active-metric", (prefs[key]?.importance || 0) > 0);
      if (show) visibleInSection++;
    });
    secEl.hidden = visibleInSection === 0;
  });
}

function updateLiveTunePreview() {
  const prefs = getPreferences();
  const activeCount = Object.values(prefs).filter(p => p.importance > 0).length;
  $("active-metrics-badge").textContent = String(activeCount);
  const top3 = getFilteredRankings().slice(0, 3);
  const preview = $("tune-live-preview");
  if (!preview) return;
  if (!top3.length) {
    preview.textContent = "No matching countries with current filters.";
    return;
  }
  preview.innerHTML = `<span class="preview-label">Top matches:</span> ` + top3.map((r, i) =>
    `<span class="preview-chip">#${i + 1} ${escapeHTML(r.item.name)} <strong>${scoreText(r.score)}</strong></span>`
  ).join("");
}

// ---------- Form <-> preferences ----------
function setSliderValue(key, value) {
  const slider = $(`pref-${key}`);
  if (!slider) return;
  slider.value = value;
  const display = $(`val-${key}`);
  if (display) display.textContent = value;
}

function setPref(key, value, importance) {
  if (value != null) setSliderValue(key, value);
  if (importance == null) return;
  const radio = $(`imp-${key}-${importance}`);
  if (radio) radio.checked = true;
}

function getPreferences() {
  const prefs = {};
  for (const key of Object.keys(METRICS)) {
    const slider = $(`pref-${key}`);
    const radio = form.querySelector(`input[name="imp-${key}"]:checked`);
    prefs[key] = {
      value: slider ? Number(slider.value) : 5,
      importance: radio ? Number(radio.value) : 0,
    };
  }
  return prefs;
}

function resetToDefaults() {
  activePersona = "custom";
  setActivePersonaButton("custom");
  for (const [key, def] of Object.entries(METRICS)) {
    if (def.type === "preference") setSliderValue(key, def.defaultTarget ?? 5);
    setPref(key, null, def.defaultImportance ?? 0);
  }
  syncQuickChipsFromPrefs();
  updateCompatibility();
}

function getHomeCountry() {
  return homeCountryId ? allCountries.find(c => c.id === homeCountryId) || null : null;
}

function populateHomeCountrySelect() {
  const sorted = [...allCountries].sort((a, b) => a.name.localeCompare(b.name));
  homeCountrySelect.innerHTML = `<option value="">Not set (ignore distance)</option>`
    + sorted.map(c => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`).join("");
}

function syncHomeProximityChip() {
  const hasHome = Boolean(homeCountryId);
  homeProxChip.hidden = !hasHome;
  if (!hasHome) return;
  const imp = getPreferences().home_proximity?.importance || 0;
  const label = imp === 10 ? "✈️ Close (High)" : imp === 6 ? "✈️ Close (Med)" : imp === 3 ? "✈️ Close (Low)" : "✈️ Proximity: Off";
  homeProxChip.textContent = label;
  homeProxChip.classList.toggle("active", imp > 0);
  homeProxChip.setAttribute("aria-pressed", String(imp > 0));
}

function applyPreset(persona) {
  activePersona = persona;
  if (persona === "custom") return;
  const preset = PERSONA_PRESETS[persona] || {};
  const keepHomeImp = homeCountryId ? (getPreferences().home_proximity?.importance || 0) : 0;
  for (const [key, def] of Object.entries(METRICS)) {
    const p = preset[key];
    if (def.type === "preference") setSliderValue(key, p?.value ?? def.defaultTarget ?? 5);
    if (key === "home_proximity") setPref(key, null, keepHomeImp);
    else setPref(key, null, p?.importance ?? 0);
  }
  syncQuickChipsFromPrefs();
}

function setActivePersonaButton(persona) {
  document.querySelectorAll(".persona-btn").forEach(btn => {
    const active = btn.dataset.persona === persona;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}

function syncQuickChipsFromPrefs() {
  const prefs = getPreferences();
  // Detect living setting
  const cityImp = prefs.largest_city_scale?.importance || 0;
  const cityVal = prefs.largest_city_scale?.value ?? 5;
  const spaceImp = prefs.countryside_space?.importance || 0;
  const spaceVal = prefs.countryside_space?.value ?? 5;
  let setting = "any";
  if (cityImp >= 6 && cityVal >= 8 && spaceImp === 0) setting = "megacity";
  else if (spaceImp >= 6 && spaceVal >= 8) setting = "countryside";
  else if (cityImp >= 6 && cityVal >= 4 && cityVal <= 7) setting = "midsize";
  document.querySelectorAll(".setting-chip").forEach(btn => {
    const on = btn.dataset.setting === setting;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", String(on));
  });

  // Sync quick priority chips
  document.querySelectorAll(".quick-chip[data-quick]").forEach(btn => {
    const q = QUICK_CHIPS[btn.dataset.quick];
    if (!q) return;
    const p = prefs[q.key];
    let on = (p?.importance || 0) >= 6;
    if (q.key === "warm_weather") on = on && p.value >= 7;
    if (q.key === "cost_of_living") on = on && p.value <= 4;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", String(on));
  });
  syncHomeProximityChip();
}

// Keep the URL in sync so the current setup can be shared as a link.
function syncHash() {
  writeHashState(METRICS, getPreferences(), {
    p: activePersona === "custom" ? null : activePersona,
    home: homeCountryId || null,
    all: includeTemplates.checked,
    reg: regionFilter.value === "all" ? null : regionFilter.value,
    safe: safeOnlyFilter.checked,
    sea: coastalFilter.checked,
    lens: activeLensId === "match" ? null : activeLensId,
    cmp: compareIds.length ? compareIds.join(",") : null,
    sel: activeId,
    v: activeTab === "map" ? null : activeTab,
  });
}

function applySharedState() {
  const shared = readHashState(METRICS);
  if (!shared) return "map";
  for (const [key, p] of Object.entries(shared.prefs)) setPref(key, p.value, p.importance);
  const persona = shared.params.get("p");
  activePersona = PERSONA_PRESETS[persona] ? persona : "custom";
  setActivePersonaButton(activePersona);
  const home = shared.params.get("home");
  if (home && allCountries.some(c => c.id === home)) {
    homeCountryId = home;
    homeCountrySelect.value = home;
  }
  includeTemplates.checked = shared.params.get("all") === "1";
  const reg = shared.params.get("reg");
  if (reg && [...regionFilter.options].some(o => o.value === reg)) regionFilter.value = reg;
  safeOnlyFilter.checked = shared.params.get("safe") === "1";
  coastalFilter.checked = shared.params.get("sea") === "1";
  const lens = shared.params.get("lens");
  if (lens && MAP_LENSES.some(l => l.id === lens)) activeLensId = lens;
  const cmp = shared.params.get("cmp");
  if (cmp) {
    const valid = new Set(allCountries.map(c => c.id));
    compareIds = [...new Set(cmp.split(",").filter(id => valid.has(id)))].slice(0, MAX_COMPARE);
  }
  activeId = shared.params.get("sel");
  syncQuickChipsFromPrefs();
  const view = shared.params.get("v");
  return view === "compare" || view === "details" ? view : "map";
}

function reportErrorURL(c) {
  const body = [
    `Country: ${c.name} (${c.id}, ${c.quality}${c.templateLabel ? `, template "${c.templateLabel}"` : ""})`,
    "",
    "Which number or text is wrong:",
    "What it should be:",
    "Source (link):",
  ].join("\n");
  const params = new URLSearchParams({ title: `Data error: ${c.name}`, body });
  return `${REPO}/issues/new?${params}`;
}

function markCustom() {
  activePersona = "custom";
  setActivePersonaButton("custom");
  syncQuickChipsFromPrefs();
  updateCompatibility();
}

// ---------- Ranking & list ----------
function isHighAdvisory(c) {
  const lvl = c.advisory?.level || "";
  return lvl.startsWith("Do Not Travel") || lvl.startsWith("Reconsider Travel");
}

function updateCompatibility() {
  const home = getHomeCountry();
  const pool = allCountries.filter(c => includeTemplates.checked || c.quality === "curated");
  rankings = rank(pool, c => countryMetrics(c, home), METRICS, getPreferences());
  visibleCount = PAGE_SIZE;
  syncSelection();
  renderRankingsList();
  renderDetails();
  renderCompare();
  updateMap();
  filterTuneCards();
  updateLiveTunePreview();
  syncHash();
}

function syncSelection() {
  const filtered = getFilteredRankings();
  if (!filtered.some(r => r.item.id === activeId)) activeId = filtered.length ? filtered[0].item.id : null;
}

function getFilteredRankings() {
  const term = searchInput.value.toLowerCase().trim();
  const minScore = Number(scoreFilter.value) || 0;
  const region = regionFilter.value;
  const safeOnly = safeOnlyFilter.checked;
  const coastalOnly = coastalFilter.checked;
  return rankings.filter(r => {
    const c = r.item;
    if (minScore > 0 && (r.score == null || r.score < minScore)) return false;
    if (region !== "all" && c.region !== region) return false;
    if (safeOnly && isHighAdvisory(c)) return false;
    if (coastalOnly && !(c.metrics?.nature_sea_beaches > 0)) return false;
    if (term && !c.name.toLowerCase().includes(term)) return false;
    return true;
  });
}

function onFilterChange() {
  visibleCount = PAGE_SIZE;
  const previous = activeId;
  syncSelection();
  renderRankingsList();
  updateLiveTunePreview();
  if (activeId !== previous) {
    renderDetails();
    updateMap();
  }
  syncHash();
}

function onActivate(el, handler) {
  el.addEventListener("click", handler);
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      handler();
    }
  });
}

function cardMiniStats(c) {
  const bits = [];
  const dist = homeDistanceInfo(c, getHomeCountry());
  const city = formatRawValue(c, "largest_city_scale");
  const temp = formatRawValue(c, "warm_weather");
  const cost = formatRawValue(c, "cost_of_living");
  if (dist) bits.push(dist.km === 0 ? "🏠 Home" : `✈️ ${dist.flightHours}h`);
  if (city) bits.push(`🏙️ ${city}`);
  if (temp) bits.push(`🌡️ ${temp}`);
  if (cost && !dist) bits.push(`💰 ${cost}`);
  return bits.join(" · ");
}

function shortMetricName(label) {
  return label.replace(/\s*\(.*\)\s*$/, "");
}

function applyWhatIfAction(action, highlightCountryId = null) {
  undoPrefsSnapshot = { prefs: getPreferences(), persona: activePersona };
  setPref(action.key, action.value ?? null, action.importance ?? null);
  activePersona = "custom";
  setActivePersonaButton("custom");
  syncQuickChipsFromPrefs();
  if (highlightCountryId) activeId = highlightCountryId;
  updateCompatibility();
}

function undoLastWhatIf() {
  if (!undoPrefsSnapshot) return;
  const { prefs, persona } = undoPrefsSnapshot;
  undoPrefsSnapshot = null;
  for (const [key, p] of Object.entries(prefs)) setPref(key, p.value, p.importance);
  activePersona = persona;
  setActivePersonaButton(persona);
  syncQuickChipsFromPrefs();
  updateCompatibility();
}

// Explains who stands out or why nobody scored high, plus 1-click counterfactual What-If suggestions.
function renderStandoutInsight(filtered) {
  const prefs = getPreferences();
  const activeKeys = Object.keys(METRICS).filter(k => (prefs[k]?.importance || 0) > 0);
  if (!filtered.length || !activeKeys.length) {
    standoutInsight.hidden = true;
    return;
  }

  const home = getHomeCountry();
  const top5 = filtered.slice(0, 5);
  const top1 = top5[0];
  const ref = filtered[Math.min(4, filtered.length - 1)];
  const topScore = top1.score ?? 0;
  const spread = topScore - (ref.score ?? topScore);

  const avgByMetric = activeKeys.map(key => {
    const scores = top5
      .map(r => r.breakdown.find(b => b.key === key)?.metricScore)
      .filter(s => s != null);
    if (!scores.length) return null;
    const avg = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
    return { key, label: shortMetricName(METRICS[key].label), avg, imp: prefs[key].importance };
  }).filter(Boolean);

  avgByMetric.sort((a, b) => a.avg - b.avg);
  const bottlenecks = avgByMetric.filter(m => m.avg < 65).slice(0, 2);
  const winners = [...avgByMetric].sort((a, b) => b.avg - a.avg).slice(0, 2);

  // Run counterfactual What-If simulations across the filtered pool
  const poolItems = filtered.map(r => r.item);
  const whatIfs = suggestWhatIfs(poolItems, c => countryMetrics(c, home), METRICS, prefs, filtered, { maxSuggestions: 2 });

  const isWarn = topScore < 75 || (filtered.length >= 5 && spread <= 3 && bottlenecks.length > 0);
  let headlineHTML;
  if (isWarn) {
    const dragText = bottlenecks.length
      ? bottlenecks.map(b => `<strong>${escapeHTML(b.label)}</strong> (top-5 avg ${b.avg}%)`).join(" &amp; ")
      : "competing priorities";
    const winText = winners[0] ? ` while scoring high on <strong>${escapeHTML(winners[0].label)}</strong> (${winners[0].avg}%)` : "";
    headlineHTML = `<strong>No clear standout (top: ${topScore}%):</strong> Top matches are held back by ${dragText}${winText}.`;
  } else {
    const leaders = top5.filter(r => r.score >= topScore - 3).slice(0, 3);
    const leaderText = leaders.map(r => `<strong>${escapeHTML(r.item.name)}</strong> (${r.score}%)`).join(", ");
    const why = winners.map(w => escapeHTML(w.label)).join(" &amp; ");
    headlineHTML = `<strong>🌟 Standouts:</strong> ${leaderText} lead on ${why}.`;
  }

  const whatIfHTML = whatIfs.length ? `
    <div class="whatif-list">
      ${whatIfs.map((w, idx) => `
        <div class="whatif-row">
          <span class="whatif-text">💡 ${escapeHTML(w.summary)}</span>
          <button type="button" class="whatif-try-btn" data-whatif="${idx}">Try it</button>
        </div>`).join("")}
    </div>` : "";

  const footerBtns = [
    undoPrefsSnapshot ? `<button type="button" class="insight-btn is-undo" id="insight-undo-btn">↩ Undo change</button>` : "",
    isWarn ? `<button type="button" class="insight-btn" id="insight-tune-btn">Fine-tune active</button>` : "",
  ].filter(Boolean).join("");

  standoutInsight.className = `standout-insight ${isWarn ? "is-warn" : "is-clear"}`;
  standoutInsight.innerHTML = `
    <div class="insight-body">${headlineHTML}</div>
    ${whatIfHTML}
    ${footerBtns ? `<div class="insight-actions">${footerBtns}</div>` : ""}`;
  standoutInsight.hidden = false;

  standoutInsight.querySelectorAll("button[data-whatif]").forEach(btn => {
    btn.addEventListener("click", () => {
      const w = whatIfs[Number(btn.dataset.whatif)];
      if (w) applyWhatIfAction(w.action, w.country?.id || null);
    });
  });
  $("insight-undo-btn")?.addEventListener("click", undoLastWhatIf);
  $("insight-tune-btn")?.addEventListener("click", () => {
    tuneActiveOnly.checked = true;
    openTuneModal();
  });
}

function renderRankingsList() {
  resultsList.innerHTML = "";
  const filtered = getFilteredRankings();
  resultsCount.textContent = `${filtered.length} / ${rankings.length}`;
  renderStandoutInsight(filtered);

  if (filtered.length === 0) {
    resultsList.innerHTML = `<div class="empty-state"><p>No countries match these filters.</p></div>`;
    return;
  }

  filtered.slice(0, visibleCount).forEach(({ item: country, score, breakdown }, index) => {
    const active = country.id === activeId;
    const compared = compareIds.includes(country.id);
    const cls = matchClass(score);
    const mini = cardMiniStats(country);
    const best = breakdown[0];
    const worst = breakdown.length > 1 ? breakdown[breakdown.length - 1] : null;
    const driverBits = [];
    if (best && best.metricScore >= 75) {
      driverBits.push(`<span class="driver-pill is-win">✓ ${escapeHTML(shortMetricName(best.label))} ${best.metricScore}%</span>`);
    }
    if (worst && worst.metricScore < 60) {
      driverBits.push(`<span class="driver-pill is-drag">✗ ${escapeHTML(shortMetricName(worst.label))} ${worst.metricScore}%</span>`);
    }

    const card = document.createElement("article");
    card.className = `country-card ${active ? "active" : ""}`;
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    if (active) card.setAttribute("aria-current", "true");
    card.innerHTML = `
      <div class="card-header-row">
        <div class="card-rank-name">
          <span class="card-rank">#${index + 1}</span>
          <h3 class="card-name">${escapeHTML(country.name)}</h3>
          ${qualityBadge(country)}
        </div>
        <span class="card-match-badge ${cls}">${scoreText(score)}</span>
      </div>
      ${mini ? `<div class="card-mini-stats">${escapeHTML(mini)}</div>` : ""}
      ${driverBits.length ? `<div class="card-drivers">${driverBits.join("")}</div>` : ""}
      <div class="card-footer-row">
        <div class="match-bar-bg"><div class="match-bar-fill ${cls}" style="width: ${score ?? 0}%;"></div></div>
        <button type="button" class="card-compare-btn${compared ? " is-compared" : ""}" data-compare="${escapeHTML(country.id)}" aria-pressed="${compared}">${compared ? "✓ Comparing" : "+ Compare"}</button>
      </div>
    `;
    const cmpBtn = card.querySelector(".card-compare-btn");
    cmpBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleCompare(country.id);
    });
    cmpBtn.addEventListener("keydown", (e) => e.stopPropagation());
    onActivate(card, () => selectCountry(country.id));
    resultsList.appendChild(card);
  });

  if (filtered.length > visibleCount) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "load-more-card";
    more.textContent = `Show More (+${filtered.length - visibleCount})`;
    more.addEventListener("click", () => {
      const firstNew = visibleCount;
      visibleCount += PAGE_SIZE;
      renderRankingsList();
      resultsList.children[firstNew]?.focus();
    });
    resultsList.appendChild(more);
  }
}

function selectCountry(id, openDetails = true) {
  activeId = id;
  renderRankingsList();
  renderDetails();
  updateMap();
  if (openDetails) showTab("details");
  else syncHash();
  detailsView.scrollTop = 0;
  if (openDetails && window.matchMedia("(max-width: 1024px)").matches) {
    $("details-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

// ---------- Surprise Me ----------
function surpriseMe() {
  const pool = getFilteredRankings().length ? getFilteredRankings() : rankings;
  if (!pool.length) return;
  const choices = pool.length > 1 ? pool.filter(r => r.item.id !== activeId) : pool;
  const pick = choices[Math.floor(Math.random() * choices.length)];
  const c = pick.item;
  const facts = [];
  const city = formatRawValue(c, "largest_city_scale");
  const dens = formatRawValue(c, "countryside_space");
  const hap = formatRawValue(c, "happiness_index");
  const temp = formatRawValue(c, "warm_weather");
  if (city) facts.push(`largest metro ${city}`);
  if (dens) facts.push(dens);
  if (temp) facts.push(`${temp} avg`);
  if (hap) facts.push(`happiness ${hap}`);

  spotlightBar.innerHTML = `
    <div class="spotlight-text">
      <strong>🎲 Spotlight: ${escapeHTML(c.name)}</strong>
      <span>${escapeHTML(facts.join(" · "))}</span>
    </div>
    <div class="spotlight-actions">
      <button type="button" class="btn secondary btn-sm" id="spotlight-again-btn">🎲 Another</button>
      <button type="button" class="close-spotlight-btn" id="spotlight-close-btn" aria-label="Dismiss spotlight">&times;</button>
    </div>`;
  spotlightBar.hidden = false;
  $("spotlight-again-btn").addEventListener("click", surpriseMe);
  $("spotlight-close-btn").addEventListener("click", () => { spotlightBar.hidden = true; });
  selectCountry(c.id, true);
}

// ---------- Map, Lenses & Tabs ----------
let worldMap = null;

function buildMapLensBar() {
  const bar = $("map-lens-bar");
  bar.innerHTML = `<span class="lens-label">Color map:</span>` + MAP_LENSES.map(l => `
    <button type="button" class="lens-btn${l.id === activeLensId ? " active" : ""}" data-lens="${l.id}" aria-pressed="${l.id === activeLensId}">${l.label}</button>`).join("");
  bar.querySelectorAll(".lens-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      activeLensId = btn.dataset.lens;
      bar.querySelectorAll(".lens-btn").forEach(b => {
        const on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", String(on));
      });
      updateMap();
      syncHash();
    });
  });
}

function initMap() {
  buildMapLensBar();
  worldMap = createWorldMap(mapView, { countries: allCountries, onSelect: selectFromMap });
  $("tab-map").addEventListener("click", () => showTab("map"));
  $("tab-details").addEventListener("click", () => showTab("details"));
  $("tab-compare").addEventListener("click", () => showTab("compare"));
}

function showTab(name) {
  activeTab = name;
  mapPane.hidden = name !== "map";
  detailsView.hidden = name !== "details";
  compareView.hidden = name !== "compare";
  for (const [id, on] of [
    ["tab-map", name === "map"],
    ["tab-details", name === "details"],
    ["tab-compare", name === "compare"],
  ]) {
    $(id).classList.toggle("active", on);
    $(id).setAttribute("aria-selected", String(on));
  }
  if (name === "compare") renderCompare();
  syncHash();
}

function updateCompareTabLabel() {
  $("tab-compare").textContent = `⚖ Compare (${compareIds.length})`;
}

function toggleCompare(id, openTab = false) {
  const idx = compareIds.indexOf(id);
  if (idx >= 0) {
    compareIds.splice(idx, 1);
  } else {
    if (compareIds.length >= MAX_COMPARE) compareIds.shift();
    compareIds.push(id);
  }
  updateCompareTabLabel();
  renderRankingsList();
  renderDetails();
  renderCompare();
  if (openTab) showTab("compare");
  else syncHash();
}

function updateMap() {
  const home = getHomeCountry();
  const baseLens = MAP_LENSES.find(l => l.id === activeLensId) || MAP_LENSES[0];
  const lens = baseLens.id === "home_proximity" && home
    ? { ...baseLens, title: `Flight from ${home.name}` }
    : baseLens;
  const rows = rankings.map(r => {
    const c = r.item;
    const cm = countryMetrics(c, home);
    const lensValue = lens.id === "match" ? r.score : cm[lens.id];
    let lensText;
    if (lens.id === "match") {
      lensText = scoreText(r.score);
    } else if (lens.id === "home_proximity") {
      const d = homeDistanceInfo(c, home);
      lensText = d ? (d.km === 0 ? "Home country" : `~${d.flightHours}h flight (${formatNumber(d.km)} km)`) : "Pick a Home country first";
    } else {
      lensText = formatRawValue(c, lens.id) || (lensValue != null ? `${lensValue}/10` : null);
    }
    return { country: c, score: r.score, lensValue, lensText };
  });
  worldMap?.update(rows, { activeId, lens });
}

function selectFromMap(id) {
  const country = allCountries.find(c => c.id === id);
  if (country?.quality === "template" && !includeTemplates.checked) {
    includeTemplates.checked = true;
    updateCompatibility();
  }
  if (!getFilteredRankings().some(r => r.item.id === id)) {
    searchInput.value = "";
    scoreFilter.value = "0";
    regionFilter.value = "all";
    safeOnlyFilter.checked = false;
    coastalFilter.checked = false;
  }
  selectCountry(id);
}

// ---------- Raw-value formatting & City vs. Countryside ----------
function cityScaleLabel(pop) {
  if (pop >= 8_000_000) return "Global megacity";
  if (pop >= 3_000_000) return "Large metropolis";
  if (pop >= 1_000_000) return "Mid-size metro";
  if (pop >= 300_000) return "Smaller city";
  return "Small town / microstate";
}

function densityLabel(d) {
  if (d <= 25) return "Vast countryside";
  if (d <= 80) return "Spacious";
  if (d <= 200) return "Balanced urban/rural";
  if (d <= 500) return "Dense";
  return "Ultra-dense urban";
}

function formatRawValue(country, key) {
  if (key === "home_proximity") {
    const d = homeDistanceInfo(country, getHomeCountry());
    if (!d) return null;
    return d.km === 0 ? "Home" : `~${d.flightHours}h (${formatNumber(d.km)} km)`;
  }
  const src = country.sources?.[key];
  if (!src || src.kind !== "data") return null;
  if (src.raw == null) return src.shortSource === "Native" ? "Native" : (src.note || "—");
  const raw = src.raw;
  switch (key) {
    case "largest_city_scale": return formatPopShort(raw);
    case "countryside_space": return `${formatNumber(raw)} / km²`;
    case "warm_weather": return `${formatNumber(raw)} °C`;
    case "seasonal_variety": return `${formatNumber(raw)} °C swing`;
    case "humidity_level": return `${formatNumber(raw)}%`;
    case "sunshine_hours": return `${formatNumber(raw)} h/yr`;
    case "cost_of_living": return `${formatNumber(raw)}× US`;
    case "safety": return `${formatNumber(raw)} / 100k`;
    case "healthcare_quality": return `${formatNumber(raw)} yrs`;
    case "work_culture": return `${formatNumber(raw)} h/wk`;
    case "air_quality": return `${formatNumber(raw)} µg/m³`;
    case "internet_speed": return `${formatNumber(raw)}%`;
    case "local_job_market": return `$${formatNumber(raw)}`;
    case "nature_forests_greenery": return `${formatNumber(raw)}%`;
    case "nature_sea_beaches": return raw === 0 ? "Landlocked" : `${formatNumber(raw)} km`;
    case "nature_mountains": return `${formatNumber(raw)} m peak`;
    case "nature_lakes_rivers": return `${formatNumber(raw)} m³`;
    case "tax_burden": return `${formatNumber(raw)}% GDP`;
    case "childcare_education_cost": return `${formatNumber(raw)}% GDP`;
    case "happiness_index": return `${formatNumber(raw)} / 10`;
    case "english_barrier": return `EPI ${formatNumber(raw)}`;
    default: {
      const unit = indicators?.metrics?.[key]?.unit || "";
      return `${formatNumber(raw)} ${unit}`.trim();
    }
  }
}

function cityCountrysideBannerHTML(c) {
  const dist = homeDistanceInfo(c, getHomeCountry());
  const citySrc = c.sources?.largest_city_scale;
  const spaceSrc = c.sources?.countryside_space;
  const urbanFact = c.indicatorFacts?.urbanPct;
  if (!dist && citySrc?.kind !== "data" && spaceSrc?.kind !== "data") return "";
  const homeBit = dist
    ? `<div class="city-pill"><strong>✈️ From ${escapeHTML(dist.homeName)}:</strong> ${dist.km === 0 ? "Your home country" : `~${dist.flightHours}h flight <em>· ${escapeHTML(formatNumber(dist.km))} km · ${dist.tzDiff === 0 ? "same time zone" : `±${dist.tzDiff}h time diff`}</em>`}</div>`
    : "";
  const cityBit = citySrc?.kind === "data"
    ? `<div class="city-pill"><strong>🏙️ Largest Metro${citySrc.cityName ? ` (${escapeHTML(citySrc.cityName)})` : ""}:</strong> ${escapeHTML(formatPopShort(citySrc.raw))} <em>· ${cityScaleLabel(citySrc.raw)}</em></div>`
    : "";
  const spaceBit = spaceSrc?.kind === "data"
    ? `<div class="city-pill"><strong>🌿 Countryside &amp; Density:</strong> ${escapeHTML(formatNumber(spaceSrc.raw))} people/km² <em>· ${densityLabel(spaceSrc.raw)}</em></div>`
    : "";
  const urbanBit = urbanFact
    ? `<div class="city-pill"><strong>🏘️ Urban Share:</strong> ${Math.round(urbanFact.value)}% urban</div>`
    : "";
  return `
    <div class="city-countryside-strip" aria-label="Distance from home and city versus countryside scale">
      ${homeBit}${cityBit}${spaceBit}${urbanBit}
    </div>`;
}

function rawSnapshotHTML(c) {
  const specs = [
    ["Avg Temp", "warm_weather"],
    ["Temp Swing", "seasonal_variety"],
    ["Price Level", "cost_of_living"],
    ["Homicide Rate", "safety"],
    ["Life Expectancy", "healthcare_quality"],
    ["Work Week", "work_culture"],
    ["Happiness", "happiness_index"],
    ["English", "english_barrier"],
  ];
  const cards = specs.map(([label, key]) => {
    const val = formatRawValue(c, key);
    if (!val) return "";
    const src = c.sources[key];
    return `
      <div class="snapshot-card">
        <span class="demographic-label">${label}</span>
        <span class="snapshot-value">${escapeHTML(val)}</span>
        <span class="metric-source">${escapeHTML(src.shortSource || src.source)} ${escapeHTML(src.year)}</span>
      </div>`;
  }).filter(Boolean).join("");
  return cards ? `
    <section class="detail-section" aria-labelledby="detail-title-snapshot">
      <h3 class="detail-section-title" id="detail-title-snapshot">At a Glance (Real-World Numbers)</h3>
      <div class="snapshot-grid">${cards}</div>
    </section>` : "";
}

// ---------- Side-by-Side Compare ----------
function renderCompare() {
  updateCompareTabLabel();
  if (compareIds.length === 0) {
    compareView.innerHTML = `
      <div class="compare-empty">
        <h3>Side-by-side Country Comparison</h3>
        <p>Click <strong>+ Compare</strong> on up to ${MAX_COMPARE} countries to compare their city scale, countryside space, real-world numbers, pros/cons, and visas side by side.</p>
        <button type="button" class="btn primary" id="compare-top3-btn">Compare top 3 matches</button>
      </div>`;
    $("compare-top3-btn")?.addEventListener("click", () => {
      compareIds = getFilteredRankings().slice(0, MAX_COMPARE).map(r => r.item.id);
      renderRankingsList();
      renderDetails();
      renderCompare();
      syncHash();
    });
    return;
  }

  const home = getHomeCountry();
  const prefs = getPreferences();
  const entries = compareIds
    .map(id => allCountries.find(c => c.id === id))
    .filter(Boolean)
    .map(c => ({ c, ...scoreMetrics(countryMetrics(c, home), METRICS, prefs) }));

  const chips = entries.map(({ c }) => `
    <span class="compare-chip">
      ${escapeHTML(c.name)}
      <button type="button" data-remove-compare="${escapeHTML(c.id)}" aria-label="Remove ${escapeHTML(c.name)} from comparison">&times;</button>
    </span>`).join("");

  const activeKeys = Object.keys(METRICS).filter(k => (prefs[k]?.importance || 0) > 0);
  const displayKeys = activeKeys.length
    ? activeKeys
    : ["largest_city_scale", "countryside_space", "warm_weather", "cost_of_living", "safety", "healthcare_quality", "english_barrier", "happiness_index"];

  const colHeads = entries.map(({ c, score }) => `
    <th>
      <div class="cmp-head-name">${escapeHTML(c.name)}</div>
      <div class="cmp-head-meta">
        <span class="card-match-badge ${matchClass(score)}">${scoreText(score)}</span>
        ${qualityBadge(c)}
      </div>
    </th>`).join("");

  const factRow = (label, fn) => `<tr><th scope="row">${label}</th>${entries.map(e => `<td>${fn(e)}</td>`).join("")}</tr>`;

  const metricRows = displayKeys.map(key => {
    const def = METRICS[key];
    const rowScores = entries.map(e => {
      const b = e.breakdown.find(x => x.key === key);
      if (b) return b.metricScore;
      const v = countryMetrics(e.c)[key];
      return v == null ? null : Math.round(v * 10);
    });
    const best = Math.max(...rowScores.filter(s => s != null), -1);
    const showBest = entries.length > 1 && best >= 0 && rowScores.some(s => s != null && s < best);
    const cells = entries.map((e, i) => {
      const v = countryMetrics(e.c, home)[key];
      const sc = rowScores[i];
      const raw = formatRawValue(e.c, key);
      const isBest = showBest && sc === best;
      const scoreBit = activeKeys.length && sc != null
        ? `<span class="cmp-score ${matchClass(sc)}">${sc}%</span>`
        : `<span class="cmp-score">${v != null ? `${v}/10` : "—"}</span>`;
      const rawBit = raw ? `<span class="cmp-raw">${escapeHTML(raw)}</span>` : `<span class="cmp-raw cmp-est">estimate</span>`;
      return `<td class="${isBest ? "cmp-best" : ""}">${scoreBit}${rawBit}</td>`;
    }).join("");
    return `<tr><th scope="row">${escapeHTML(def.label)}</th>${cells}</tr>`;
  }).join("");

  const detailCols = entries.map(({ c }) => `
    <div class="compare-col">
      <h4>${escapeHTML(c.name)}</h4>
      ${c.advisory ? `<div class="advisory-banner"><strong>${escapeHTML(c.advisory.level)}</strong></div>` : ""}
      <div class="compare-sub"><strong>Pros</strong>${listHTML(c.pros)}</div>
      <div class="compare-sub"><strong>Cons</strong>${listHTML(c.cons)}</div>
      <div class="compare-sub"><strong>Visas</strong><p class="card-summary">${escapeHTML(c.visaInfo)}</p></div>
    </div>`).join("");

  compareView.innerHTML = `
    <div class="compare-bar">
      <div class="compare-chips">${chips}</div>
      <button type="button" class="btn secondary btn-sm" id="compare-clear-btn">Clear all</button>
    </div>
    ${entries.length === 1 ? `<p class="card-summary">Add 1 or 2 more countries from the rankings list to compare side by side.</p>` : ""}

    <div class="compare-table-wrap">
      <table class="compare-table">
        <thead><tr><th>Factor</th>${colHeads}</tr></thead>
        <tbody>
          ${factRow("Region", ({ c }) => escapeHTML(c.region || "—"))}
          ${home ? factRow(`Flight from ${escapeHTML(home.name)}`, ({ c }) => {
            const d = homeDistanceInfo(c, home);
            return d ? (d.km === 0 ? "Home country" : `~${d.flightHours}h <span class="cmp-raw">(${escapeHTML(formatNumber(d.km))} km · ±${d.tzDiff}h)</span>`) : "—";
          }) : ""}
          ${factRow("Largest Metro", ({ c }) => {
            const s = c.sources?.largest_city_scale;
            return s?.kind === "data" ? `${escapeHTML(formatPopShort(s.raw))} <span class="cmp-raw">(${cityScaleLabel(s.raw)})</span>` : "—";
          })}
          ${factRow("Density / Space", ({ c }) => {
            const s = c.sources?.countryside_space;
            return s?.kind === "data" ? `${escapeHTML(formatNumber(s.raw))}/km² <span class="cmp-raw">(${densityLabel(s.raw)})</span>` : "—";
          })}
          ${factRow("Advisory", ({ c }) => c.advisory ? `<span class="cmp-adv">${escapeHTML(c.advisory.level)}</span>` : `<span class="cmp-ok">Standard</span>`)}
          ${factRow("Population", ({ c }) => c.indicatorFacts?.population ? escapeHTML(formatNumber(c.indicatorFacts.population.value)) : "—")}
          ${factRow("GDP / cap (PPP)", ({ c }) => c.indicatorFacts?.gdpPerCapitaPPP ? `$${escapeHTML(formatNumber(c.indicatorFacts.gdpPerCapitaPPP.value))}` : "—")}
          <tr class="cmp-section-row"><th colspan="${entries.length + 1}">${activeKeys.length ? "Active Metrics (match % & real value)" : "Key Indicators (0–10 score & real value)"}</th></tr>
          ${metricRows}
        </tbody>
      </table>
    </div>

    <section class="detail-section">
      <h3 class="detail-section-title">Tradeoffs &amp; Visas Side by Side</h3>
      <div class="compare-columns" style="grid-template-columns: repeat(${entries.length}, minmax(220px, 1fr));">${detailCols}</div>
    </section>
  `;

  compareView.querySelectorAll("button[data-remove-compare]").forEach(btn => {
    btn.addEventListener("click", () => toggleCompare(btn.dataset.removeCompare));
  });
  $("compare-clear-btn")?.addEventListener("click", () => {
    compareIds = [];
    renderRankingsList();
    renderDetails();
    renderCompare();
    syncHash();
  });
}

// ---------- Details ----------
function listHTML(items) {
  return (items || []).map(t => `<div class="pro-con-item">${escapeHTML(t)}</div>`).join("");
}

function dataNoteHTML(c) {
  const n = Object.values(c.sources || {}).filter(src => src.kind === "data").length;
  const total = Object.keys(METRICS).length;
  const advisory = c.advisory
    ? `<div class="advisory-banner" role="alert"><strong>Travel &amp; Safety Advisory (${escapeHTML(c.advisory.level)}):</strong> ${escapeHTML(c.advisory.note)} <a href="${escapeHTML(c.advisory.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(c.advisory.source)}</a></div>`
    : "";
  if (c.quality === "template") {
    return `${advisory}<div class="data-note"><strong>Template profile.</strong> The text and remaining ${total - n} subjective scores come from the generic
      "${escapeHTML(c.templateLabel)}" template. ${n} of ${total} scores come from public datasets (source &amp; year shown on each).</div>`;
  }
  return `${advisory}<div class="data-note">${n} of ${total} scores come from public datasets (source &amp; year shown on each). The remaining ${total - n} are subjective
    hand-made estimates (~2026); check official government portals for current visa rules.</div>`;
}

function renderDetails() {
  const entry = rankings.find(r => r.item.id === activeId);
  if (!entry) {
    detailsView.innerHTML = `<div class="empty-state"><p>No country matches your search or filter.</p></div>`;
    return;
  }
  const { item: c, score, breakdown } = entry;
  const isTemplate = c.quality === "template";
  const persona = activePersona !== "custom" && c.personas?.[activePersona];
  const { summary, overview, pros, cons } = persona || c;
  const tag = isTemplate ? ` <span class="quality-badge template">Generic template text</span>` : "";
  const cls = matchClass(score);

  const home = getHomeCountry();
  const prefs = getPreferences();
  const bottleneck = countryBottleneck(countryMetrics(c, home), METRICS, prefs, score);
  const bottleneckHTML = bottleneck ? `
    <div class="country-bottleneck">
      <span>💡 <strong>What holds ${escapeHTML(c.name)} back:</strong> <strong>${escapeHTML(shortMetricName(bottleneck.label))}</strong>${formatRawValue(c, bottleneck.key) ? ` (${escapeHTML(formatRawValue(c, bottleneck.key))})` : ""}. Without that constraint, ${escapeHTML(c.name)} would be a <strong>${bottleneck.withoutScore}% match</strong> (+${bottleneck.lift}%).</span>
      <button type="button" class="whatif-try-btn" id="relax-bottleneck-btn">Relax ${escapeHTML(shortMetricName(bottleneck.label))}</button>
    </div>` : "";

  const breakdownHTML = breakdown.map(b => {
    const bc = matchClass(b.metricScore);
    const src = c.sources?.[b.key];
    const isReal = src?.kind === "data" || b.key === "home_proximity";
    const transform = indicators?.metrics?.[b.key]?.transform || "";
    const pill = isReal ? `<span class="wb-pill">${escapeHTML(b.key === "home_proximity" ? "GPS" : (src?.shortSource || "DATA"))}</span> ` : "";
    const sourceLine = `<div class="metric-source${isReal ? " metric-source-wb" : ""}"${isReal && transform ? ` title="${escapeHTML(transform)}"` : ""}>${pill}${escapeHTML(describeSource(c, b.key, indicators, home))}</div>`;
    const rating = b.type === "preference" ? `Target: ${b.target} | Rating: ${b.value}` : `Rating: ${b.value}/10`;
    return `
      <div class="breakdown-card">
        <span class="breakdown-card-label">${escapeHTML(b.label)}</span>
        <div class="breakdown-card-score-row">
          <span class="breakdown-card-score ${bc}">${b.metricScore}%</span>
          <span class="breakdown-card-percent">match</span>
        </div>
        <div class="breakdown-bar-bg"><div class="breakdown-bar-fill ${bc}" style="width: ${b.metricScore}%;"></div></div>
        <div class="breakdown-details"><span>${rating}</span><span>Imp: ${b.importance}</span></div>
        ${sourceLine}
      </div>`;
  }).join("");

  const indFacts = c.indicatorFacts || {};
  const factItems = [
    ["Capital City", c.facts?.capital, ""],
    ["Official Language(s)", c.facts?.languages, ""],
    ["Currency", c.facts?.currency, ""],
    ["Population", indFacts.population && formatNumber(indFacts.population.value), indFacts.population && `${indFacts.population.source || "World Bank"} ${indFacts.population.year}`],
    ["GDP per capita (PPP)", indFacts.gdpPerCapitaPPP && `$${formatNumber(indFacts.gdpPerCapitaPPP.value)}`, indFacts.gdpPerCapitaPPP && `${indFacts.gdpPerCapitaPPP.source || "World Bank"} ${indFacts.gdpPerCapitaPPP.year}`],
  ];
  const facts = factItems
    .filter(([, v]) => v)
    .map(([label, v, note]) => `
      <div class="demographic-card">
        <span class="demographic-label">${label}</span>
        <span class="demographic-value">${escapeHTML(v)}</span>
        ${note ? `<span class="metric-source">${escapeHTML(note)}</span>` : ""}
      </div>`).join("");
  const citiesLine = c.cities?.length
    ? `<p class="overview-text"><strong>Major cities:</strong> ${c.cities.map(escapeHTML).join(", ")}</p>` : "";

  const icon = (d) => `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const compared = compareIds.includes(c.id);
  const officialLinks = [
    c.officialPortal ? `<a href="${escapeHTML(c.officialPortal.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(c.officialPortal.label)}</a>` : "",
    c.iso3 && c.iso3 !== "TWN" ? `<a href="https://data.worldbank.org/country/${encodeURIComponent(c.iso3)}" target="_blank" rel="noopener noreferrer">World Bank profile</a>` : "",
    `<a href="${escapeHTML(c.advisory?.url || "https://travel.state.gov/content/travel/en/traveladvisories/traveladvisories.html")}" target="_blank" rel="noopener noreferrer">Travel advisories</a>`,
  ].filter(Boolean).join(" · ");

  detailsView.innerHTML = `
    <header class="details-header">
      <div class="details-title">
        <h2>${escapeHTML(c.name)} ${qualityBadge(c)}</h2>
        ${persona ? `<span class="perspective-badge">${PERSONA_LABELS[activePersona]}</span>` : ""}
        <p class="subtitle">${escapeHTML(summary)}</p>
      </div>
      <div class="details-score-box">
        <span class="details-percentage ${cls}">${scoreText(score)}</span>
        <span class="details-score-label">Compatibility Match</span>
        <button type="button" class="details-compare-btn${compared ? " is-compared" : ""}" id="details-compare-btn" aria-pressed="${compared}">${compared ? "✓ In Compare" : "+ Add to Compare"}</button>
      </div>
    </header>

    ${dataNoteHTML(c)}
    ${cityCountrysideBannerHTML(c)}
    ${bottleneckHTML}
    ${rawSnapshotHTML(c)}

    <section class="detail-section" aria-labelledby="detail-title-overview">
      <h3 class="detail-section-title" id="detail-title-overview">Overview${tag}</h3>
      <p class="overview-text">${escapeHTML(overview)}</p>
    </section>

    <section class="detail-section" aria-labelledby="detail-title-facts">
      <h3 class="detail-section-title" id="detail-title-facts">Quick Facts</h3>
      <div class="demographics-grid">${facts}</div>
      ${citiesLine}
      <p class="card-summary">${escapeHTML(meta.facts)}</p>
    </section>

    <section class="detail-section" aria-labelledby="detail-title-proscons">
      <h3 class="detail-section-title" id="detail-title-proscons">Key Tradeoffs${tag}</h3>
      <div class="pros-cons-grid">
        <div class="pros-list">
          <h4 class="pro-con-header pro">${icon('<polyline points="20 6 9 17 4 12"></polyline>')} Pros</h4>
          ${listHTML(pros)}
        </div>
        <div class="cons-list">
          <h4 class="pro-con-header con">${icon('<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>')} Cons</h4>
          ${listHTML(cons)}
        </div>
      </div>
    </section>

    <section class="detail-section" aria-labelledby="detail-title-visa">
      <h3 class="detail-section-title" id="detail-title-visa">Residency &amp; Visas${tag}</h3>
      <div class="visa-box"><p>${escapeHTML(c.visaInfo)}</p></div>
    </section>

    <section class="detail-section" aria-labelledby="detail-title-breakdown">
      <h3 class="detail-section-title" id="detail-title-breakdown">Metric-by-Metric Compatibility</h3>
      ${breakdownHTML ? `<div class="breakdown-grid">${breakdownHTML}</div>` : `<p class="card-summary">All metrics are currently turned off. Pick a vibe or open Fine-tune to set priorities.</p>`}
    </section>

    <p class="detail-links">
      ${officialLinks ? `${officialLinks}<br>` : ""}
      <a href="${escapeHTML(reportErrorURL(c))}" target="_blank" rel="noopener noreferrer">Report an error for ${escapeHTML(c.name)}</a>
      · <a href="about.html">How the score works</a>
      · <a href="about.html#open-data">Where the real data comes from</a>
    </p>
  `;
  $("details-compare-btn")?.addEventListener("click", () => toggleCompare(c.id));
  if (bottleneck) {
    $("relax-bottleneck-btn")?.addEventListener("click", () => {
      applyWhatIfAction({ key: bottleneck.key, importance: bottleneck.nextImp }, c.id);
    });
  }
}

// ---------- Fine-Tune Modal ----------
function openTuneModal() {
  filterTuneCards();
  updateLiveTunePreview();
  tuneModal.hidden = false;
  $("close-tune-btn").focus();
}

function closeTuneModal() {
  if (tuneModal.hidden) return;
  tuneModal.hidden = true;
  $("open-tune-btn").focus();
}

function trapModalFocus(modal, e) {
  if (e.key !== "Tab" || modal.hidden) return;
  const focusable = [...modal.querySelectorAll("button, input, [tabindex]")]
    .filter(el => !el.disabled && el.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!focusable.includes(document.activeElement)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  } else if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

// ---------- Quiz ----------
const quizModal = $("quiz-modal");
const quizForm = $("quiz-form");
const quizProgress = $("quiz-progress");
const quizPrevBtn = $("quiz-prev-btn");
const quizNextBtn = $("quiz-next-btn");
const TOTAL_QUIZ_SLIDES = 6;
let currentQuizSlide = 1;

const priorities = [
  { key: "cost_tax", label: "💰 Cost & Tax", desc: "Cost of living, housing costs, taxes" },
  { key: "climate_nature", label: "☀️ Climate & Nature", desc: "Temperatures, mountains, beaches, forests" },
  { key: "safety_health", label: "🛡️ Safety & Health", desc: "Homicide rate, air quality, life expectancy" },
  { key: "work_business", label: "💻 Work & Tech", desc: "Internet access, income level, business ease" },
  { key: "culture_lifestyle", label: "🗣️ Culture & Lifestyle", desc: "Pace of life, friendliness, English level" },
];

const PRIORITY_METRICS = {
  cost_tax: ["cost_of_living", "housing_affordability", "tax_burden", "childcare_education_cost", "dining_food_cost"],
  climate_nature: ["warm_weather", "seasonal_variety", "nature_mountains", "nature_lakes_rivers", "nature_sea_beaches", "nature_forests_greenery", "humidity_level", "sunshine_hours"],
  safety_health: ["safety", "healthcare_quality", "air_quality", "happiness_index"],
  work_business: ["internet_speed", "local_job_market", "ease_of_doing_business", "road_quality"],
  culture_lifestyle: ["pace_of_life", "english_barrier", "social_tolerance", "bureaucracy_difficulty", "foreigner_friendliness"],
};

function optionCards(name, options, { compact = false, checkFirst = true } = {}) {
  return options.map(([value, icon, title, desc], i) => `
    <label class="quiz-option-card${compact ? " quiz-option-compact" : ""}">
      <input type="radio" name="${name}" value="${escapeHTML(value)}"${checkFirst && i === 0 ? " checked" : ""}>
      <div class="option-content">
        <span class="option-icon">${icon}</span>
        <div class="option-details"><strong>${escapeHTML(title)}</strong>${desc ? `<span>${escapeHTML(desc)}</span>` : ""}</div>
      </div>
    </label>`).join("");
}

const quizQuestion = (text, style = "") => `<h3 class="quiz-question"${style ? ` style="${style}"` : ""}>${escapeHTML(text)}</h3>`;

const QUIZ_GOALS = [
  ["nomad", "💻", "Digital Nomad / Remote Worker", "Affordable living, good internet, warm sun, and simple remote visas."],
  ["family", "🏡", "Family Relocation", "Safety, healthcare, schooling, air quality, and long-term stability."],
  ["entrepreneur", "💼", "Entrepreneur / Business Owner", "Regulatory clarity, low bureaucracy, and favorable taxes."],
  ["phd", "🎓", "PhD Scholar / Researcher", "Academic stipends, research satisfaction, and livable costs."],
];
const QUIZ_SETTING = [
  ["setting_megacity", "🏙️", "Global Megacity (5M+)", "I want massive urban energy, global airports, and endless culture (Tokyo, London, NYC, Seoul)."],
  ["setting_midsize", "🌆", "Mid-size City (1–5M)", "A livable metro with urban amenities without mega-sprawl (Lisbon, Vienna, Zurich, Helsinki)."],
  ["setting_countryside", "🌲", "Small Cities & Countryside", "Low density, wide open nature, and quieter towns (Iceland, Norway, New Zealand, Slovenia)."],
  ["setting_any", "🌍", "No Strong Preference", "I'm open to either megacities or smaller towns."],
];
const QUIZ_LANG = [
  ["english_barrier", "🇬🇧", "English-Friendly Only", "Minimal language barrier in daily life."],
  ["willing_basic", "🗣️", "Willing to Learn the Basics", "Okay studying basics for everyday life."],
  ["immersion", "📚", "Full Integration", "Happy to learn the local language fluently."],
];
const QUIZ_VISA = [
  ["nomad", "✈️", "Simple Digital Nomad Visas", "Fast remote-worker entry paths."],
  ["corporate", "💼", "Employment Sponsorship", "Residency via a local employer."],
  ["entrepreneur", "💻", "Business Setup / Investment", "Residency through company creation or investment."],
  ["family", "🏠", "Long-term Family Resettlement", "Stable path toward permanent residency."],
];
const QUIZ_COST_HIGH = [
  ["reduce_cost", "📉", "Drastically Reduce Costs", "Much lower living costs to boost savings."],
  ["infra_priority", "🏥", "Quality Over Savings", "Top-tier safety, health, and infrastructure regardless of price."],
  ["tax_opt", "📊", "Minimize Taxes Above All", "Low tax revenue and business-friendly rules."],
];
const QUIZ_COST_LOW = [
  ["keep_ultra_low", "🪙", "Keep Costs Ultra-Low", "Most budget-friendly countries possible."],
  ["job_potential", "📈", "Earning & Career Potential", "High-income economies and strong career markets."],
  ["balanced_life", "⚖️", "Balanced Infrastructure", "Moderate costs with strong healthcare and public services."],
];
const QUIZ_CLIMATE_WARM = [
  ["keep_warm", "☀️", "Keep it Warm / Sunny", "Warm, sunny, coastal or tropical setting."],
  ["escape_heat", "❄️", "Escape the Heat / Four Seasons", "Distinct seasonal changes or cooler weather."],
];
const QUIZ_CLIMATE_COOL = [
  ["escape_cold", "☀️", "Escape the Cold / Year-round Warmth", "Warm, sunny destination with beaches."],
  ["keep_cool", "⛰️", "Enjoy Four Seasons / Mountains", "Mild or cooler four-season climates."],
];

function buildQuizSlides() {
  const names = [...new Set(allCountries.map(c => c.name))].sort();
  const slide = (n, inner) => `<div class="quiz-slide" id="quiz-slide-${n}"${n > 1 ? " hidden" : ""}>${inner}</div>`;
  $("quiz-slide-container").innerHTML = [
    slide(1, `${quizQuestion("What is your primary goal for exploring countries?")}
      <div class="quiz-options">${optionCards("q-goal", QUIZ_GOALS)}</div>`),
    slide(2, `${quizQuestion("City vs. Countryside: what scale of place do you want to live in?")}
      <div class="quiz-options">${optionCards("q-setting", QUIZ_SETTING)}</div>`),
    slide(3, `${quizQuestion("Where do you live currently? (optional)")}
      <div class="quiz-disc-search-wrap">
        <input type="text" id="quiz-country-search" class="quiz-disc-search" placeholder="Search current country..." aria-label="Search countries">
      </div>
      <div class="quiz-options quiz-options-scrollable" id="quiz-country-options">
        ${optionCards("q-current-country", names.map(n => [n, "📍", n]), { compact: true, checkFirst: false })}
      </div>`),
    slide(4, ""),
    slide(5, `${quizQuestion("Rank the five pillars in order of importance (use ▲/▼):")}
      <div class="quiz-options" id="quiz-priorities-list" style="gap: 6px;"></div>`),
    slide(6, `${quizQuestion("Local language & visa expectations:")}
      <div class="quiz-options">${optionCards("q-lang-pref", QUIZ_LANG)}</div>
      ${quizQuestion("Preferred visa path:", "margin-top: 16px;")}
      <div class="quiz-options">${optionCards("q-visa-pref", QUIZ_VISA)}</div>`),
  ].join("");

  $("quiz-country-search").addEventListener("input", (e) => {
    const query = e.target.value.toLowerCase().trim();
    document.querySelectorAll("#quiz-country-options .quiz-option-card").forEach(card => {
      card.style.display = card.textContent.toLowerCase().includes(query) ? "" : "none";
    });
  });
}

function renderPrioritiesList() {
  const list = $("quiz-priorities-list");
  list.innerHTML = "";
  const swap = (a, b, direction) => {
    [priorities[a], priorities[b]] = [priorities[b], priorities[a]];
    renderPrioritiesList();
    const moved = list.children[b];
    const next = moved.querySelector(direction === "up" ? ".btn-swap-up" : ".btn-swap-down");
    (next.disabled ? moved.querySelector("button:not([disabled])") : next).focus();
  };
  priorities.forEach((item, idx) => {
    const card = document.createElement("div");
    card.className = "option-content";
    card.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:10px 14px;border:1.5px solid var(--border);border-radius:8px;background:var(--bg);";
    card.innerHTML = `
      <div style="display: flex; align-items: center; gap: 12px;">
        <span style="font-weight: bold; color: var(--primary); font-size: 14px;">#${idx + 1}</span>
        <div style="display: flex; flex-direction: column;">
          <strong style="font-size: 13px; color: var(--text);">${item.label}</strong>
          <span style="font-size: 10px; color: var(--text-muted);">${item.desc}</span>
        </div>
      </div>
      <div style="display: flex; gap: 4px;">
        <button type="button" class="btn secondary btn-swap-up" style="padding: 4px 8px; font-size: 11px;" aria-label="Move ${escapeHTML(item.label)} up" ${idx === 0 ? "disabled" : ""}>▲</button>
        <button type="button" class="btn secondary btn-swap-down" style="padding: 4px 8px; font-size: 11px;" aria-label="Move ${escapeHTML(item.label)} down" ${idx === priorities.length - 1 ? "disabled" : ""}>▼</button>
      </div>`;
    card.querySelector(".btn-swap-up").addEventListener("click", () => swap(idx, idx - 1, "up"));
    card.querySelector(".btn-swap-down").addEventListener("click", () => swap(idx, idx + 1, "down"));
    list.appendChild(card);
  });
}

let lastSlide4CountryKey = null;

function populateAdaptiveSlide4() {
  const checked = quizForm.querySelector('input[name="q-current-country"]:checked');
  const country = checked ? allCountries.find(c => c.name === checked.value) : null;
  const key = country?.id || "__none__";
  const slide4 = $("quiz-slide-4");
  if (lastSlide4CountryKey === key && slide4.childElementCount > 0) return;
  lastSlide4CountryKey = key;

  const name = country?.name;
  const cost = country?.metrics?.cost_of_living ?? 5;
  const warm = country?.metrics?.warm_weather ?? 5;
  const costQuestion = !country ? "What is your primary objective regarding finances?"
    : cost >= 7 ? `You currently live in ${name} (relatively expensive). What is your financial goal?`
    : `You live in ${name} (relatively affordable). What is your financial goal?`;
  const climateQuestion = !country ? "What weather profile do you prefer?"
    : warm >= 7 ? `${name} has a warm climate. What weather do you want next?`
    : `${name} has a cool or seasonal climate. What weather do you want next?`;

  slide4.innerHTML = `
    ${quizQuestion(costQuestion)}
    <div class="quiz-options">${optionCards("q-adaptive-financial", cost >= 7 ? QUIZ_COST_HIGH : QUIZ_COST_LOW)}</div>
    ${quizQuestion(climateQuestion, "margin-top: 20px;")}
    <div class="quiz-options">${optionCards("q-adaptive-climate", warm >= 7 ? QUIZ_CLIMATE_WARM : QUIZ_CLIMATE_COOL)}</div>`;
}

function showQuizSlide(n) {
  if (n === 4) populateAdaptiveSlide4();
  if (n === 5) renderPrioritiesList();
  document.querySelectorAll(".quiz-slide").forEach(s => { s.hidden = s.id !== `quiz-slide-${n}`; });
  quizProgress.style.width = `${(n / TOTAL_QUIZ_SLIDES) * 100}%`;
  quizPrevBtn.disabled = n === 1;
  quizNextBtn.textContent = n === TOTAL_QUIZ_SLIDES ? "Finish" : "Next";
}

const QUIZ_ADJUSTMENTS = {
  setting_megacity: [["largest_city_scale", 10, 10], ["countryside_space", 2, 0]],
  setting_midsize: [["largest_city_scale", 6, 10], ["countryside_space", 5, 6]],
  setting_countryside: [["largest_city_scale", 2, 6], ["countryside_space", 9, 10]],
  setting_any: [["largest_city_scale", 5, 0], ["countryside_space", 5, 0]],
  reduce_cost: [["cost_of_living", 2, 10], ["housing_affordability", null, 10]],
  infra_priority: [["cost_of_living", null, 0], ["healthcare_quality", null, 10]],
  tax_opt: [["tax_burden", 2, 10]],
  keep_ultra_low: [["cost_of_living", 1, 10]],
  job_potential: [["local_job_market", null, 10]],
  balanced_life: [["cost_of_living", 5, 6], ["healthcare_quality", null, 10]],
  keep_warm: [["warm_weather", 9, 10]],
  escape_cold: [["warm_weather", 9, 10]],
  escape_heat: [["warm_weather", 2, 10], ["seasonal_variety", 9, 10]],
  keep_cool: [["warm_weather", 2, 10], ["seasonal_variety", 9, 10]],
  english_barrier: [["english_barrier", null, 10]],
  willing_basic: [["english_barrier", null, 3]],
  immersion: [["english_barrier", null, 0]],
  nomad: [["visa_difficulty", null, 10], ["internet_speed", null, 10]],
  corporate: [["visa_difficulty", null, 6], ["local_job_market", null, 10]],
  entrepreneur: [["ease_of_doing_business", null, 10], ["tax_burden", null, 6]],
  family: [["childcare_quality", null, 10], ["safety", null, 10]],
};

function finishQuiz() {
  const answers = new FormData(quizForm);
  const pickedHomeName = answers.get("q-current-country");
  const pickedHome = pickedHomeName ? allCountries.find(c => c.name === pickedHomeName) : null;
  if (pickedHome) {
    homeCountryId = pickedHome.id;
    homeCountrySelect.value = pickedHome.id;
  }
  applyPreset(answers.get("q-goal") || "nomad");

  const rankImportance = [10, 6, 3, 0, 0];
  priorities.forEach((p, i) => {
    for (const key of PRIORITY_METRICS[p.key]) setPref(key, null, rankImportance[i]);
  });

  for (const name of ["q-setting", "q-adaptive-financial", "q-adaptive-climate", "q-lang-pref", "q-visa-pref"]) {
    for (const [key, value, importance] of QUIZ_ADJUSTMENTS[answers.get(name)] || []) setPref(key, value, importance);
  }

  setActivePersonaButton(activePersona);
  syncQuickChipsFromPrefs();
  updateCompatibility();
  closeQuiz();
}

function openQuiz() {
  lastSlide4CountryKey = null;
  buildQuizSlides();
  currentQuizSlide = 1;
  showQuizSlide(1);
  quizModal.hidden = false;
  $("close-quiz-btn").focus();
}

function closeQuiz() {
  if (quizModal.hidden) return;
  quizModal.hidden = true;
  $("open-quiz-btn").focus();
}

// ---------- Event wiring ----------
function setupEventListeners() {
  const onPrefChange = debounce(markCustom, 140);

  form.querySelectorAll("input[type='range']").forEach(slider => {
    const display = $(`val-${slider.id.replace("pref-", "")}`);
    slider.addEventListener("input", () => {
      if (display) display.textContent = slider.value;
      onPrefChange();
    });
  });
  form.querySelectorAll("input[type='radio']").forEach(r => r.addEventListener("change", onPrefChange));
  form.querySelectorAll(".info-btn").forEach(btn => {
    const box = $(`info-${btn.dataset.info}`);
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      box.hidden = !box.hidden;
      btn.classList.toggle("active", !box.hidden);
      btn.setAttribute("aria-expanded", String(!box.hidden));
    });
  });

  // One-click Vibe presets
  document.querySelectorAll(".persona-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      setActivePersonaButton(btn.dataset.persona);
      applyPreset(btn.dataset.persona);
      updateCompatibility();
    });
  });

  // Living Setting chips (City vs. Countryside)
  document.querySelectorAll(".setting-chip").forEach(btn => {
    btn.addEventListener("click", () => {
      const profile = SETTING_PROFILES[btn.dataset.setting];
      if (!profile) return;
      for (const [key, cfg] of Object.entries(profile)) setPref(key, cfg.value, cfg.importance);
      markCustom();
    });
  });

  // Family / Home country selector & quick proximity cycle chip
  homeCountrySelect.addEventListener("change", () => {
    homeCountryId = homeCountrySelect.value;
    if (homeCountryId) {
      if ((getPreferences().home_proximity?.importance || 0) === 0) setPref("home_proximity", null, 6);
    } else {
      setPref("home_proximity", null, 0);
      if (activeLensId === "home_proximity") activeLensId = "match";
    }
    syncQuickChipsFromPrefs();
    updateCompatibility();
  });

  homeProxChip.addEventListener("click", () => {
    const cur = getPreferences().home_proximity?.importance || 0;
    const next = cur === 0 ? 6 : cur === 6 ? 10 : cur === 10 ? 3 : 0;
    setPref("home_proximity", null, next);
    markCustom();
  });

  // Quick Priority chips
  document.querySelectorAll(".quick-chip[data-quick]").forEach(btn => {
    btn.addEventListener("click", () => {
      const q = QUICK_CHIPS[btn.dataset.quick];
      if (!q) return;
      const turningOn = !btn.classList.contains("active");
      if (turningOn) {
        setPref(q.key, q.on.value ?? null, q.on.importance);
        for (const [ek, ev, ei] of q.extra || []) setPref(ek, ev, ei);
      } else {
        setPref(q.key, null, 0);
        for (const [ek] of q.extra || []) setPref(ek, null, 0);
      }
      markCustom();
    });
  });

  // Filters
  searchInput.addEventListener("input", onFilterChange);
  scoreFilter.addEventListener("change", onFilterChange);
  regionFilter.addEventListener("change", onFilterChange);
  safeOnlyFilter.addEventListener("change", onFilterChange);
  coastalFilter.addEventListener("change", onFilterChange);
  includeTemplates.addEventListener("change", updateCompatibility);

  // Surprise Me
  $("surprise-btn").addEventListener("click", surpriseMe);

  // Fine-Tune Modal
  $("open-tune-btn").addEventListener("click", openTuneModal);
  $("close-tune-btn").addEventListener("click", closeTuneModal);
  $("done-tune-btn").addEventListener("click", closeTuneModal);
  tuneModal.addEventListener("click", (e) => { if (e.target === tuneModal) closeTuneModal(); });
  tuneModal.addEventListener("keydown", (e) => trapModalFocus(tuneModal, e));
  tuneSearch.addEventListener("input", filterTuneCards);
  tuneActiveOnly.addEventListener("change", filterTuneCards);
  $("tune-reset-btn").addEventListener("click", resetToDefaults);

  // Quiz Modal
  $("open-quiz-btn").addEventListener("click", openQuiz);
  $("close-quiz-btn").addEventListener("click", closeQuiz);
  quizModal.addEventListener("click", (e) => { if (e.target === quizModal) closeQuiz(); });
  quizModal.addEventListener("keydown", (e) => trapModalFocus(quizModal, e));
  quizPrevBtn.addEventListener("click", () => {
    if (currentQuizSlide > 1) showQuizSlide(--currentQuizSlide);
  });
  quizNextBtn.addEventListener("click", () => {
    if (currentQuizSlide < TOTAL_QUIZ_SLIDES) showQuizSlide(++currentQuizSlide);
    else finishQuiz();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeQuiz();
      closeTuneModal();
    }
  });
}

buildPreferenceForm();
setupEventListeners();
setupCopyLink($("copy-link-btn"));
reloadOnExternalHashChange();
loadCountryData()
  .then(data => {
    meta = data.meta;
    indicators = data.indicators;
    allCountries = data.countries;
    populateHomeCountrySelect();
    const startTab = applySharedState();
    syncQuickChipsFromPrefs();
    initMap();
    updateCompatibility();
    if (startTab !== "map") showTab(startTab);
  })
  .catch(err => {
    console.error("Failed to load country data:", err);
    resultsCount.textContent = "Error loading data.";
  });
