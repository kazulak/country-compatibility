/*
 * Shared scoring engine, distance/proximity helpers, and URL state helpers.
 *
 * metricDefs: { key: { label, type: "maximize" | "preference" } }
 *   - maximize:   metricScore = (value / 10) ^ 1.35
 *   - preference: metricScore = exp(-(|target - value| / 4.2) ^ 2)
 *   Total blends 50% weighted arithmetic mean + 50% weighted geometric mean (0.05 floor)
 *   so balanced winners stand out clearly while misses on key priorities drag the score down.
 * prefs:      { key: { value, importance } }   (importance 0 = ignored)
 * metrics:    { key: number 0-10 }             (missing keys are skipped, not guessed)
 */

export function scoreMetrics(metrics, metricDefs, prefs) {
  let arithSum = 0;
  let geomLogSum = 0;
  let totalWeight = 0;
  const breakdown = [];

  for (const [key, def] of Object.entries(metricDefs)) {
    const pref = prefs[key] || { value: 5, importance: 0 };
    const weight = Number(pref.importance) || 0;
    const value = metrics[key];
    if (weight === 0 || value == null) continue;

    const target = def.type === "preference" ? Number(pref.value) : 10;
    const clamped = Math.max(0, Math.min(10, Number(value)));
    const metricScore = def.type === "preference"
      ? Math.exp(-Math.pow(Math.abs(target - clamped) / 4.2, 2))
      : Math.pow(clamped / 10, 1.35);

    arithSum += metricScore * weight;
    geomLogSum += Math.log(Math.max(0.05, metricScore)) * weight;
    totalWeight += weight;
    breakdown.push({
      key,
      label: def.label,
      type: def.type,
      value: Math.round(clamped * 10) / 10,
      target,
      importance: weight,
      metricScore: Math.round(metricScore * 100),
    });
  }

  breakdown.sort((a, b) => b.metricScore - a.metricScore);
  // Nothing requested at all: everything matches equally (100). Something requested but no data
  // for any of it: null ("no data"), so data-less items can't outrank real matches.
  const requested = Object.values(prefs).some(p => Number(p.importance) > 0);
  let score;
  if (totalWeight > 0) {
    const arith = arithSum / totalWeight;
    const geom = Math.exp(geomLogSum / totalWeight);
    score = Math.round((0.5 * arith + 0.5 * geom) * 100);
  } else {
    score = requested ? null : 100;
  }
  return { score, breakdown };
}

// Returns [{ item, score, breakdown }] sorted by score desc (null scores last), then name asc.
export function rank(items, getMetrics, metricDefs, prefs) {
  return items
    .map(item => ({ item, ...scoreMetrics(getMetrics(item), metricDefs, prefs) }))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.item.name.localeCompare(b.item.name));
}

// Great-circle distance (km) between two [lat, lon] points via Haversine formula.
export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(a))));
}

// Approximate direct flight duration in hours (0.5h takeoff/landing + 820 km/h cruise).
export function estimateFlightHours(km) {
  if (km < 50) return 0;
  return Math.round((0.5 + km / 820) * 10) / 10;
}

// Approximate timezone difference in hours from longitude delta (0..12h).
export function estimateTimezoneDiff(lon1, lon2) {
  const delta = Math.abs(lon1 - lon2);
  return Math.round(Math.min(delta, 360 - delta) / 15);
}

// Converts distance in km to a 0-10 proximity score (0 km = 10, ~1,500 km = 7.3, ~4,500 km = 3.9, 12,000+ km < 1).
export function proximityScore(km) {
  return Math.round(Math.min(10, Math.max(0, 10 * Math.exp(-Math.max(0, km) / 4800))) * 10) / 10;
}

export async function loadJSON(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

export function escapeHTML(text) {
  return String(text ?? "").replace(/[&<>"']/g, ch => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
  ));
}

export function matchClass(score) {
  if (score == null) return "match-none";
  return score >= 75 ? "match-high" : score >= 50 ? "match-medium" : "match-low";
}

// "83%", or "n/a" when nothing you asked for has data.
export function scoreText(score) {
  return score == null ? "n/a" : `${score}%`;
}

export function debounce(fn, ms = 150) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

// Countries using a template get the template's text and scores; the country's own fields win.
export function resolveCountry(country, templates) {
  if (country.quality !== "template") return country;
  const t = templates[country.template];
  return { ...t, templateLabel: t.label, ...country };
}

// Shareable state in the URL hash: #w=safety.10,warm_weather.6.7&sel=portugal
// w lists metric.importance[.target] for every metric that counts; anything not listed is off.
const IMPORTANCES = [0, 3, 6, 10];

export function writeHashState(metricDefs, prefs, extra = {}) {
  const weights = Object.entries(prefs)
    .filter(([key, p]) => metricDefs[key] && p.importance > 0)
    .map(([key, p]) => (metricDefs[key].type === "preference" ? `${key}.${p.importance}.${p.value}` : `${key}.${p.importance}`));
  const params = new URLSearchParams({ w: weights.join(",") || "none" });
  for (const [k, v] of Object.entries(extra)) {
    if (v != null && v !== false && v !== "") params.set(k, v === true ? "1" : v);
  }
  history.replaceState(null, "", `#${params.toString().replace(/%2C/g, ",")}`);
}

// Returns { prefs, params } from the URL hash, or null when the URL carries no shared state.
// prefs[key] = { importance, value? }; value is only present when the link set a target.
export function readHashState(metricDefs) {
  const params = new URLSearchParams(location.hash.slice(1));
  if (!params.has("w")) return null;
  const prefs = Object.fromEntries(Object.keys(metricDefs).map(key => [key, { importance: 0 }]));
  for (const part of params.get("w").split(",")) {
    const [key, imp, target] = part.split(".");
    const importance = Number(imp);
    if (!metricDefs[key] || !IMPORTANCES.includes(importance)) continue;
    prefs[key] = { importance };
    const value = Number(target);
    if (target != null && target !== "" && Number.isInteger(value) && value >= 0 && value <= 10) prefs[key].value = value;
  }
  return { prefs, params };
}

// A shared link pasted into an already-open tab only changes the hash; reload so it gets applied.
// (writeHashState uses replaceState, which does not fire hashchange.)
export function reloadOnExternalHashChange() {
  window.addEventListener("hashchange", () => location.reload());
}

// Wires a "copy link" button: copies the current URL (which always holds the live state).
export function setupCopyLink(button) {
  if (!button) return;
  const label = button.textContent;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      button.textContent = "✓ Link copied";
    } catch {
      button.textContent = "Copy the address bar URL";
    }
    setTimeout(() => { button.textContent = label; }, 2000);
  });
}
