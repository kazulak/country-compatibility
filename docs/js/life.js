/**
 * Country Compass - UI controller.
 * Reads sliders/importance pills, ranks countries with the shared engine, renders cards + details,
 * and runs the persona quiz. Data comes from data/countries.json with open datasets merged from data/indicators.json.
 */
import {
  scoreMetrics, rank, escapeHTML, matchClass, scoreText, debounce,
  readHashState, writeHashState, setupCopyLink, reloadOnExternalHashChange,
} from "./engine.js";
import {
  METRIC_SECTIONS, METRICS, ADVANCED_METRIC_SECTIONS,
  countryMetrics, loadCountryData, describeSource, formatNumber,
} from "./metrics.js";
import { createWorldMap } from "./map.js";

const ALL_TOGGLES = [...new Set(Object.values(ADVANCED_METRIC_SECTIONS))];
const IMPORTANCE_LEVELS = [["0", "Off"], ["3", "Low"], ["6", "Med"], ["10", "High"]];
const PAGE_SIZE = 15;
const MAX_COMPARE = 3;

const PERSONA_LABELS = {
  phd: "🎓 PhD Perspective",
  family: "🏡 Family Perspective",
  entrepreneur: "💼 Entrepreneur Perspective",
  nomad: "💻 Digital Nomad Perspective",
};

const PERSONA_PRESETS = {
  custom: { toggles: {}, metrics: {} },
  phd: {
    toggles: { "toggle-academia_research": true },
    metrics: {
      phd_stipend_ppp: { importance: 10 },
      academic_satisfaction: { importance: 10 },
      cost_of_living: { importance: 6, value: 4 },
      internet_speed: { importance: 6 },
    },
  },
  family: {
    toggles: { "toggle-society_lifestyle": true, "toggle-cost_visas": true, "toggle-climate_nature": true },
    metrics: {
      safety: { importance: 10 },
      healthcare_quality: { importance: 10 },
      childcare_quality: { importance: 10 },
      childcare_education_cost: { importance: 10 },
      happiness_index: { importance: 6 },
      air_quality: { importance: 6 },
      cost_of_living: { importance: 6, value: 5 },
      housing_affordability: { importance: 6 },
    },
  },
  entrepreneur: {
    toggles: { "toggle-infrastructure_work": true, "toggle-society_lifestyle": true },
    metrics: {
      ease_of_doing_business: { importance: 10 },
      internet_speed: { importance: 10 },
      tax_burden: { importance: 10, value: 2 },
      bureaucracy_difficulty: { importance: 10 },
      local_job_market: { importance: 6 },
    },
  },
  nomad: {
    toggles: { "toggle-society_lifestyle": true, "toggle-cost_visas": true },
    metrics: {
      internet_speed: { importance: 10 },
      cost_of_living: { importance: 10, value: 3 },
      dining_food_cost: { importance: 10 },
      visa_difficulty: { importance: 10 },
      bureaucracy_difficulty: { importance: 6 },
      social_tolerance: { importance: 6 },
      foreigner_friendliness: { importance: 6 },
      english_barrier: { importance: 6 },
    },
  },
};

// ---------- State & DOM ----------
let allCountries = [];
let meta = {};
let indicators = null;      // Open indicator metadata (sources, units, transforms), or null if it failed to load
let rankings = [];          // [{item, score, breakdown}] for the current pool
let activeId = null;
let visibleCount = PAGE_SIZE;
let activePersona = "custom";
let compareIds = [];
let activeTab = "map";

const $ = (id) => document.getElementById(id);
const form = $("preferences-form");
const resultsList = $("results-list");
const resultsCount = $("results-count");
const detailsView = $("details-view");
const mapView = $("map-view");
const compareView = $("compare-view");
const searchInput = $("search-country");
const scoreFilter = $("filter-score");
const regionFilter = $("filter-region");
const safeOnlyFilter = $("filter-safe-only");
const coastalFilter = $("filter-coastal");
const includeTemplates = $("include-templates");

const qualityBadge = (c) => c.quality === "template"
  ? `<span class="quality-badge template">Template</span>`
  : `<span class="quality-badge">Curated</span>`;

// ---------- Build preference form from METRICS ----------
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
    <div class="preference-item">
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
    const core = entries.filter(([, d]) => d.section === sec.id && !d.advanced);
    const adv = entries.filter(([, d]) => d.section === sec.id && d.advanced);
    return `
      <section class="form-section">
        <div class="section-header-row">
          <h2 class="section-title">${escapeHTML(sec.title)}</h2>
          <label class="toggle-switch" title="${escapeHTML(sec.toggleTitle)}">
            <input type="checkbox" id="toggle-${sec.id}" class="advanced-toggle">
            <span class="toggle-slider"></span>
            <span class="toggle-label">Advanced</span>
          </label>
        </div>
        ${core.map(([k, d]) => metricControlHTML(k, d)).join("")}
        <div id="adv-${sec.id}" class="advanced-container" hidden>
          ${adv.map(([k, d]) => metricControlHTML(k, d)).join("")}
        </div>
      </section>`;
  }).join("");
}

// ---------- Form <-> preferences ----------
function setSliderValue(key, value) {
  const slider = $(`pref-${key}`);
  if (!slider) return;
  slider.value = value;
  const display = $(`val-${key}`);
  if (display) display.textContent = value;
}

function setToggle(toggleId, checked) {
  const toggle = $(toggleId);
  if (!toggle) return;
  toggle.checked = checked;
  $(toggleId.replace("toggle-", "adv-")).hidden = !checked;
}

// Set a slider target and/or importance (0/3/6/10) for one metric; opens its advanced section if needed.
function setPref(key, value, importance) {
  if (value != null) setSliderValue(key, value);
  if (importance == null) return;
  if (importance > 0 && ADVANCED_METRIC_SECTIONS[key]) setToggle(ADVANCED_METRIC_SECTIONS[key], true);
  const radio = $(`imp-${key}-${importance}`);
  if (radio) radio.checked = true;
}

function getPreferences() {
  const prefs = {};
  for (const key of Object.keys(METRICS)) {
    const toggle = ADVANCED_METRIC_SECTIONS[key] && $(ADVANCED_METRIC_SECTIONS[key]);
    const active = !toggle || toggle.checked;
    const slider = $(`pref-${key}`);
    const radio = form.querySelector(`input[name="imp-${key}"]:checked`);
    prefs[key] = {
      value: slider ? Number(slider.value) : 5,
      importance: active && radio ? Number(radio.value) : 0,
    };
  }
  return prefs;
}

function applyPreset(persona) {
  activePersona = persona;
  if (persona === "custom") return; // keep the user's current settings when switching back to Custom
  const preset = PERSONA_PRESETS[persona];
  const toggles = { ...preset.toggles };
  for (const [key, p] of Object.entries(preset.metrics)) {
    if ((p.importance ?? 0) > 0 && ADVANCED_METRIC_SECTIONS[key]) toggles[ADVANCED_METRIC_SECTIONS[key]] = true;
  }
  for (const id of ALL_TOGGLES) setToggle(id, !!toggles[id]);
  for (const key of Object.keys(METRICS)) {
    const p = preset.metrics[key] || {};
    setSliderValue(key, p.value ?? 5);
    const radio = $(`imp-${key}-${p.importance ?? (ADVANCED_METRIC_SECTIONS[key] ? 0 : 6)}`);
    if (radio) radio.checked = true;
  }
}

function setActivePersonaButton(persona) {
  document.querySelectorAll(".persona-btn").forEach(btn => {
    const active = btn.dataset.persona === persona;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}

// Keep the URL in sync so the current setup can be shared as a link.
function syncHash() {
  writeHashState(METRICS, getPreferences(), {
    p: activePersona === "custom" ? null : activePersona,
    all: includeTemplates.checked,
    reg: regionFilter.value === "all" ? null : regionFilter.value,
    safe: safeOnlyFilter.checked,
    sea: coastalFilter.checked,
    cmp: compareIds.length ? compareIds.join(",") : null,
    sel: activeId,
    v: activeTab === "map" ? null : activeTab,
  });
}

// Restores a shared link's settings. Returns the requested right-panel tab ("map"|"details"|"compare").
function applySharedState() {
  const shared = readHashState(METRICS);
  if (!shared) return "map";
  for (const id of ALL_TOGGLES) setToggle(id, false);
  for (const [key, p] of Object.entries(shared.prefs)) setPref(key, p.value, p.importance);
  const persona = shared.params.get("p");
  activePersona = PERSONA_PRESETS[persona] ? persona : "custom";
  setActivePersonaButton(activePersona);
  includeTemplates.checked = shared.params.get("all") === "1";
  const reg = shared.params.get("reg");
  if (reg && [...regionFilter.options].some(o => o.value === reg)) regionFilter.value = reg;
  safeOnlyFilter.checked = shared.params.get("safe") === "1";
  coastalFilter.checked = shared.params.get("sea") === "1";
  const cmp = shared.params.get("cmp");
  if (cmp) {
    const valid = new Set(allCountries.map(c => c.id));
    compareIds = [...new Set(cmp.split(",").filter(id => valid.has(id)))].slice(0, MAX_COMPARE);
  }
  activeId = shared.params.get("sel");
  const view = shared.params.get("v");
  return view === "compare" || view === "details" ? view : "map";
}

const REPO = "https://github.com/kazulak/country-compatibility";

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
  updateCompatibility();
}

// ---------- Ranking & list ----------
function isHighAdvisory(c) {
  const lvl = c.advisory?.level || "";
  return lvl.startsWith("Do Not Travel") || lvl.startsWith("Reconsider Travel");
}

function updateCompatibility() {
  const pool = allCountries.filter(c => includeTemplates.checked || c.quality === "curated");
  rankings = rank(pool, countryMetrics, METRICS, getPreferences());
  visibleCount = PAGE_SIZE;
  syncSelection();
  renderRankingsList();
  renderDetails();
  renderCompare();
  updateMap();
  syncHash();
}

// Keep the selection while it is listed; otherwise select the top listed country (or none).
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

function renderRankingsList() {
  resultsList.innerHTML = "";
  const filtered = getFilteredRankings();
  resultsCount.textContent = `Matches: ${filtered.length} / ${rankings.length}`;

  filtered.slice(0, visibleCount).forEach(({ item: country, score }, index) => {
    const active = country.id === activeId;
    const compared = compareIds.includes(country.id);
    const cls = matchClass(score);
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
      <p class="card-summary">${escapeHTML(country.summary)}</p>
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
    more.textContent = `Show More Matches (+${filtered.length - visibleCount})`;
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
  syncHash();
  if (openDetails) showTab("details");
  detailsView.scrollTop = 0;
  // In the single-column layout the details sit below the list; bring them into view.
  if (openDetails && window.matchMedia("(max-width: 1024px)").matches) {
    $("details-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

// ---------- Map & Tabs ----------
let worldMap = null;

function initMap() {
  worldMap = createWorldMap(mapView, { countries: allCountries, onSelect: selectFromMap });
  $("tab-map").addEventListener("click", () => showTab("map"));
  $("tab-details").addEventListener("click", () => showTab("details"));
  $("tab-compare").addEventListener("click", () => showTab("compare"));
}

function showTab(name) {
  activeTab = name;
  mapView.hidden = name !== "map";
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
  worldMap?.update(rankings.map(r => ({ country: r.item, score: r.score })), { activeId });
}

function selectFromMap(id) {
  const country = allCountries.find(c => c.id === id);
  if (country?.quality === "template" && !includeTemplates.checked) {
    includeTemplates.checked = true;
    updateCompatibility(); // adds template countries to the ranked pool
  }
  // Clear filters that would hide the pick from the list.
  if (!getFilteredRankings().some(r => r.item.id === id)) {
    searchInput.value = "";
    scoreFilter.value = "0";
    regionFilter.value = "all";
    safeOnlyFilter.checked = false;
    coastalFilter.checked = false;
  }
  selectCountry(id);
}

// ---------- Raw-value formatting & Side-by-Side Compare ----------
function formatRawValue(country, key) {
  const src = country.sources?.[key];
  if (!src || src.kind !== "data") return null;
  if (src.raw == null) return src.shortSource === "Native" ? "Native" : (src.note || "—");
  const raw = src.raw;
  switch (key) {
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

function renderCompare() {
  updateCompareTabLabel();
  if (compareIds.length === 0) {
    compareView.innerHTML = `
      <div class="compare-empty">
        <h3>Side-by-side Country Comparison</h3>
        <p>Click <strong>+ Compare</strong> on up to ${MAX_COMPARE} countries in the rankings list to compare their match scores, real-world numbers, pros/cons, and visa rules side by side.</p>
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

  const prefs = getPreferences();
  const entries = compareIds
    .map(id => allCountries.find(c => c.id === id))
    .filter(Boolean)
    .map(c => ({ c, ...scoreMetrics(countryMetrics(c), METRICS, prefs) }));

  const chips = entries.map(({ c }) => `
    <span class="compare-chip">
      ${escapeHTML(c.name)}
      <button type="button" data-remove-compare="${escapeHTML(c.id)}" aria-label="Remove ${escapeHTML(c.name)} from comparison">&times;</button>
    </span>`).join("");

  const activeKeys = Object.keys(METRICS).filter(k => (prefs[k]?.importance || 0) > 0);
  const displayKeys = activeKeys.length
    ? activeKeys
    : ["warm_weather", "cost_of_living", "safety", "healthcare_quality", "english_barrier", "work_culture", "happiness_index", "local_job_market"];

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
      const v = countryMetrics(e.c)[key];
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
      <button type="button" class="btn secondary" id="compare-clear-btn">Clear all</button>
    </div>
    ${entries.length === 1 ? `<p class="card-summary">Add 1 or 2 more countries from the rankings list to compare side by side.</p>` : ""}

    <div class="compare-table-wrap">
      <table class="compare-table">
        <thead><tr><th>Factor</th>${colHeads}</tr></thead>
        <tbody>
          ${factRow("Region", ({ c }) => escapeHTML(c.region || "—"))}
          ${factRow("Advisory", ({ c }) => c.advisory ? `<span class="cmp-adv">${escapeHTML(c.advisory.level)}</span>` : `<span class="cmp-ok">Standard</span>`)}
          ${factRow("Capital", ({ c }) => escapeHTML(c.facts?.capital || "—"))}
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
    return `${advisory}<div class="data-note"><strong>Template profile.</strong> The text on this page and the remaining ${total - n} subjective scores come from the generic
      "${escapeHTML(c.templateLabel)}" template and were not written individually for ${escapeHTML(c.name)}.
      ${n} of ${total} scores come from public datasets (source and year shown on each).</div>`;
  }
  return `${advisory}<div class="data-note">${n} of ${total} scores come from public datasets (source and year shown on each). The remaining ${total - n} are subjective
    hand-made estimates (~2026); visa rules change frequently — check official government portals.</div>`;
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

  const breakdownHTML = breakdown.map(b => {
    const bc = matchClass(b.metricScore);
    const src = c.sources?.[b.key];
    const isReal = src?.kind === "data";
    const transform = indicators?.metrics?.[b.key]?.transform || "";
    const pill = isReal ? `<span class="wb-pill">${escapeHTML(src.shortSource || "DATA")}</span> ` : "";
    const sourceLine = `<div class="metric-source${isReal ? " metric-source-wb" : ""}"${isReal && transform ? ` title="${escapeHTML(transform)}"` : ""}>${pill}${escapeHTML(describeSource(c, b.key, indicators))}</div>`;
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
      ${breakdownHTML ? `<div class="breakdown-grid">${breakdownHTML}</div>` : `<p class="card-summary">All metrics are currently turned off. Enable at least one metric to see a breakdown.</p>`}
    </section>

    <p class="detail-links">
      ${officialLinks ? `${officialLinks}<br>` : ""}
      <a href="${escapeHTML(reportErrorURL(c))}" target="_blank" rel="noopener noreferrer">Report an error for ${escapeHTML(c.name)}</a>
      · <a href="about.html">How the score works</a>
      · <a href="about.html#open-data">Where the real data comes from</a>
    </p>
  `;
  $("details-compare-btn")?.addEventListener("click", () => toggleCompare(c.id));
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

// option = [value, icon, title, description]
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
  ["nomad", "💻", "Digital Nomad / Remote Worker", "I want affordable living, good internet, warm sun, and simple digital nomad visas."],
  ["family", "🏡", "Family Relocation", "I prioritize safety, healthcare, good schools, and stable long-term residency."],
  ["entrepreneur", "💼", "Entrepreneur / Business Owner", "I focus on startup ecosystems, ease of doing business, and tax burdens."],
  ["phd", "🎓", "PhD Scholar / Researcher", "I'm looking for academic stipends, research freedom, and university connections."],
];
const QUIZ_LANG = [
  ["english_barrier", "🇬🇧", "English-Friendly Only", "I want to live where English is extremely widely spoken; language barriers should be minimal."],
  ["willing_basic", "🗣️", "Willing to Learn the Basics", "I can study the local language for daily transactions and polite interaction."],
  ["immersion", "📚", "Full Integration", "I want to learn the local language fluently and fully immerse myself in the local culture."],
];
const QUIZ_VISA = [
  ["nomad", "✈️", "Simple Digital Nomad Visas", "Fast online visa entry paths for remote workers without local corporate entities."],
  ["corporate", "💼", "Employment Sponsorship", "Residency tied to a local company employment visa."],
  ["entrepreneur", "💻", "Business Setup / Investment", "Residency earned by opening a local corporate company or investment."],
  ["family", "🏠", "Long-term Family Resettlement", "Stable pathways leading to permanent residency and future citizenship."],
];
const QUIZ_COST_HIGH = [
  ["reduce_cost", "📉", "Drastically Reduce Costs", "I want a much lower cost of living to boost my savings and purchasing power."],
  ["infra_priority", "🏥", "Quality Over Savings", "I'm willing to pay for top-tier infrastructure, safety, and public services regardless of cost."],
  ["tax_opt", "📊", "Minimize Taxes Above All", "My priority is a low tax burden and business-friendly regulations."],
];
const QUIZ_COST_LOW = [
  ["keep_ultra_low", "🪙", "Keep Costs Ultra-Low", "I want to live in the most budget-friendly countries possible."],
  ["job_potential", "📈", "Earning & Career Potential", "I'm moving to access high-wage job markets and better corporate environments."],
  ["balanced_life", "⚖️", "Balanced Infrastructure", "A moderate cost of living but with strong public healthcare, transit, and services."],
];
const QUIZ_CLIMATE_WARM = [
  ["keep_warm", "☀️", "Keep it Warm / Sunny", "I love warm climates and want to remain in a sunny, tropical or coastal setting."],
  ["escape_heat", "❄️", "Escape the Heat / Seasonal variety", "I prefer distinct seasonal changes, cooler weather, or mountain snow."],
];
const QUIZ_CLIMATE_COOL = [
  ["escape_cold", "☀️", "Escape the Cold / Year-round Warmth", "I want to move to a hot, sunny country with high sunshine hours and beaches."],
  ["keep_cool", "⛰️", "Enjoy Four Seasons / Mountain topographies", "I enjoy mild weather, seasonal changes, or colder mountain/forest climates."],
];

function buildQuizSlides() {
  const names = [...new Set(allCountries.map(c => c.name))].sort();
  const slide = (n, inner) => `<div class="quiz-slide" id="quiz-slide-${n}"${n > 1 ? " hidden" : ""}>${inner}</div>`;
  $("quiz-slide-container").innerHTML = [
    slide(1, `${quizQuestion("What is your primary objective or persona for moving abroad?")}
      <div class="quiz-options">${optionCards("q-goal", QUIZ_GOALS)}</div>`),
    slide(2, `${quizQuestion("Where do you live currently?")}
      <div class="quiz-disc-search-wrap">
        <input type="text" id="quiz-country-search" class="quiz-disc-search" placeholder="Search current country..." aria-label="Search countries">
      </div>
      <div class="quiz-options quiz-options-scrollable" id="quiz-country-options">
        ${optionCards("q-current-country", names.map(n => [n, "📍", n]), { compact: true, checkFirst: false })}
      </div>`),
    slide(3, `${quizQuestion("Rank the five pillars in order of importance to you (use ▲/▼ to sort):")}
      <div class="quiz-options" id="quiz-priorities-list" style="gap: 6px;"></div>`),
    slide(4, ""), // filled on entry by populateAdaptiveSlide4()
    slide(5, `${quizQuestion("What are your local language expectations?")}
      <div class="quiz-options">${optionCards("q-lang-pref", QUIZ_LANG)}</div>`),
    slide(6, `${quizQuestion("How do you prefer to handle visas and paperwork?")}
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
  // Preserve user answers when returning to Slide 4 without changing the home country.
  if (lastSlide4CountryKey === key && slide4.childElementCount > 0) return;
  lastSlide4CountryKey = key;

  const name = country?.name;
  const cost = country?.metrics?.cost_of_living ?? 5;
  const warm = country?.metrics?.warm_weather ?? 5;
  // Without a home country, ask neutral questions instead of assuming one.
  const costQuestion = !country ? "What is your primary objective regarding finances?"
    : cost >= 7 ? `You currently live in ${name}, which is rated as relatively expensive here. What is your priority for your next destination?`
    : `You live in ${name}, which is rated as relatively affordable here. What is your primary objective regarding finances?`;
  const climateQuestion = !country ? "What weather profile do you prefer next?"
    : warm >= 7 ? `${name} is rated as a warm climate. What weather profile are you looking for next?`
    : `${name} is rated as a cool or seasonal climate. What weather profile do you prefer next?`;

  slide4.innerHTML = `
    ${quizQuestion(costQuestion)}
    <div class="quiz-options">${optionCards("q-adaptive-financial", cost >= 7 ? QUIZ_COST_HIGH : QUIZ_COST_LOW)}</div>
    ${quizQuestion(climateQuestion, "margin-top: 20px;")}
    <div class="quiz-options">${optionCards("q-adaptive-climate", warm >= 7 ? QUIZ_CLIMATE_WARM : QUIZ_CLIMATE_COOL)}</div>`;
}

function showQuizSlide(n) {
  if (n === 3) renderPrioritiesList();
  if (n === 4) populateAdaptiveSlide4();
  document.querySelectorAll(".quiz-slide").forEach(s => { s.hidden = s.id !== `quiz-slide-${n}`; });
  quizProgress.style.width = `${(n / TOTAL_QUIZ_SLIDES) * 100}%`;
  quizPrevBtn.disabled = n === 1;
  quizNextBtn.textContent = n === TOTAL_QUIZ_SLIDES ? "Finish" : "Next";
}

// Each answer nudges [metric, sliderValue|null, importance|null] entries on top of the base persona preset.
const QUIZ_ADJUSTMENTS = {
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
  applyPreset(answers.get("q-goal") || "nomad");

  // Priority order: rank 1-2 high, 3 medium, 4 low, 5 off.
  const rankImportance = [10, 10, 6, 3, 0];
  priorities.forEach((p, i) => {
    for (const key of PRIORITY_METRICS[p.key]) setPref(key, null, rankImportance[i]);
  });

  for (const name of ["q-adaptive-financial", "q-adaptive-climate", "q-lang-pref", "q-visa-pref"]) {
    for (const [key, value, importance] of QUIZ_ADJUSTMENTS[answers.get(name)] || []) setPref(key, value, importance);
  }

  setActivePersonaButton(activePersona);
  updateCompatibility();
  closeQuiz();
}

// The quiz is a modal dialog: focus moves in, Tab stays inside, focus returns on close.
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

function trapQuizFocus(e) {
  if (e.key !== "Tab" || quizModal.hidden) return;
  const focusable = [...quizModal.querySelectorAll("button, input, [tabindex]")]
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

// ---------- Event wiring ----------
function setupEventListeners() {
  const onPrefChange = debounce(markCustom, 180);

  form.querySelectorAll("input[type='range']").forEach(slider => {
    const display = $(`val-${slider.id.replace("pref-", "")}`);
    slider.addEventListener("input", () => {
      if (display) display.textContent = slider.value;
      onPrefChange();
    });
  });
  form.querySelectorAll("input[type='radio']").forEach(r => r.addEventListener("change", onPrefChange));
  form.querySelectorAll(".advanced-toggle").forEach(toggle => {
    toggle.addEventListener("change", () => {
      $(toggle.id.replace("toggle-", "adv-")).hidden = !toggle.checked;
      onPrefChange();
    });
  });
  form.querySelectorAll(".info-btn").forEach(btn => {
    const box = $(`info-${btn.dataset.info}`);
    btn.setAttribute("aria-label", `About ${METRICS[btn.dataset.info]?.label ?? "this metric"}`);
    btn.setAttribute("aria-expanded", "false");
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      box.hidden = !box.hidden;
      btn.classList.toggle("active", !box.hidden);
      btn.setAttribute("aria-expanded", String(!box.hidden));
    });
  });

  searchInput.addEventListener("input", onFilterChange);
  scoreFilter.addEventListener("change", onFilterChange);
  regionFilter.addEventListener("change", onFilterChange);
  safeOnlyFilter.addEventListener("change", onFilterChange);
  coastalFilter.addEventListener("change", onFilterChange);
  includeTemplates.addEventListener("change", updateCompatibility);

  document.querySelectorAll(".persona-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      setActivePersonaButton(btn.dataset.persona);
      applyPreset(btn.dataset.persona);
      updateCompatibility();
    });
  });

  $("open-quiz-btn").addEventListener("click", openQuiz);
  $("close-quiz-btn").addEventListener("click", closeQuiz);
  quizModal.addEventListener("click", (e) => { if (e.target === quizModal) closeQuiz(); });
  quizModal.addEventListener("keydown", trapQuizFocus);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeQuiz(); });
  quizPrevBtn.addEventListener("click", () => {
    if (currentQuizSlide > 1) showQuizSlide(--currentQuizSlide);
  });
  quizNextBtn.addEventListener("click", () => {
    if (currentQuizSlide < TOTAL_QUIZ_SLIDES) showQuizSlide(++currentQuizSlide);
    else finishQuiz();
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
    const startTab = applySharedState();
    initMap();
    updateCompatibility();
    if (startTab !== "map") showTab(startTab);
  })
  .catch(err => {
    console.error("Failed to load country data:", err);
    resultsCount.textContent = "Error loading data.";
  });
