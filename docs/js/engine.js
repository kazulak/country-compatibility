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

const STEP_DOWN = { 10: 6, 6: 3, 3: 0 };
const IMP_LABEL = { 10: "High", 6: "Med", 3: "Low", 0: "Off" };

// Counterfactual sensitivity engine: tests single-step preference relaxations, target nudges,
// and high-variance tie-breakers to explain what single change would unlock a stronger match.
// Returns up to `maxSuggestions` items: [{ kind, key, label, summary, action, impact, country?, newScore?, oldScore? }]
export function suggestWhatIfs(items, getMetrics, metricDefs, prefs, currentRankings, { maxSuggestions = 3 } = {}) {
  if (!currentRankings || currentRankings.length < 3) return [];
  const activeKeys = Object.keys(metricDefs).filter(k => (prefs[k]?.importance || 0) > 0);
  if (!activeKeys.length) return [];

  const curTop = currentRankings[0];
  const curTopScore = curTop.score ?? 0;
  const curById = new Map(currentRankings.map((r, idx) => [r.item.id, { score: r.score ?? 0, rank: idx + 1 }]));
  const metricsById = new Map(items.map(item => [item.id, getMetrics(item)]));
  const candidates = [];

  const evalPerturbed = (key, patch) => {
    const nextPrefs = { ...prefs, [key]: { ...(prefs[key] || { value: 5, importance: 0 }), ...patch } };
    let best = null;
    for (const item of items) {
      const { score } = scoreMetrics(metricsById.get(item.id), metricDefs, nextPrefs);
      if (score == null) continue;
      if (!best || score > best.score || (score === best.score && item.name.localeCompare(best.item.name) < 0)) {
        best = { item, score };
      }
    }
    return best;
  };

  // 1. Relax importance by one step (High->Med, Med->Low, Low->Off)
  for (const key of activeKeys) {
    const curImp = prefs[key].importance;
    const nextImp = STEP_DOWN[curImp];
    if (nextImp == null) continue;
    // Don't suggest turning off the sole active metric
    if (nextImp === 0 && activeKeys.length === 1) continue;
    const winner = evalPerturbed(key, { importance: nextImp });
    if (!winner) continue;
    const prev = curById.get(winner.item.id) || { score: 0, rank: 99 };
    const gainForWinner = winner.score - prev.score;
    const gainOverTop = winner.score - curTopScore;
    if (gainOverTop >= 4 || (winner.item.id !== curTop.item.id && gainForWinner >= 8 && winner.score >= 76)) {
      candidates.push({
        kind: "relax",
        key,
        label: metricDefs[key].label,
        country: winner.item,
        oldScore: prev.score,
        newScore: winner.score,
        gain: gainForWinner,
        gainOverTop,
        impact: gainOverTop * 2 + gainForWinner,
        summary: `Lower ${metricDefs[key].label.replace(/\s*\(.*\)\s*$/, "")} (${IMP_LABEL[curImp]} → ${IMP_LABEL[nextImp]}): ${winner.item.name} jumps ${prev.score}% → ${winner.score}% (#1)`,
        action: { key, importance: nextImp },
      });
    }
  }

  // 2. Nudge preference slider target by ±2
  for (const key of activeKeys) {
    const def = metricDefs[key];
    if (def.type !== "preference") continue;
    const curVal = Number(prefs[key].value ?? 5);
    let bestNudge = null;
    for (const delta of [-2, 2]) {
      const nextVal = Math.max(0, Math.min(10, curVal + delta));
      if (nextVal === curVal) continue;
      const winner = evalPerturbed(key, { value: nextVal });
      if (!winner) continue;
      const prev = curById.get(winner.item.id) || { score: 0, rank: 99 };
      const gainForWinner = winner.score - prev.score;
      const gainOverTop = winner.score - curTopScore;
      if (gainOverTop >= 4 || (winner.item.id !== curTop.item.id && gainForWinner >= 10 && winner.score >= 78)) {
        const impact = gainOverTop * 2 + gainForWinner;
        if (!bestNudge || impact > bestNudge.impact) {
          bestNudge = {
            kind: "nudge",
            key,
            label: def.label,
            country: winner.item,
            oldScore: prev.score,
            newScore: winner.score,
            gain: gainForWinner,
            gainOverTop,
            impact,
            summary: `Shift ${def.label.replace(/\s*\(.*\)\s*$/, "")} target (${curVal} → ${nextVal}): ${winner.item.name} reaches ${winner.score}% (#1)`,
            action: { key, value: nextVal },
          };
        }
      }
    }
    if (bestNudge) candidates.push(bestNudge);
  }

  // 3. Tie-breaker differentiator when top 5 are tightly clustered
  const top5 = currentRankings.slice(0, Math.min(5, currentRankings.length));
  const spread = (top5[0].score ?? 0) - (top5[top5.length - 1].score ?? 0);
  if (spread <= 6) {
    let bestSplit = null;
    for (const [key, def] of Object.entries(metricDefs)) {
      if ((prefs[key]?.importance || 0) > 0 || def.computed) continue;
      const vals = top5.map(r => metricsById.get(r.item.id)?.[key]).filter(v => v != null);
      if (vals.length < 3) continue;
      const range = Math.max(...vals) - Math.min(...vals);
      if (range >= 4.0 && (!bestSplit || range > bestSplit.range)) {
        const hiItem = top5.reduce((a, b) => ((metricsById.get(b.item.id)?.[key] ?? -1) > (metricsById.get(a.item.id)?.[key] ?? -1) ? b : a));
        const loItem = top5.reduce((a, b) => ((metricsById.get(b.item.id)?.[key] ?? 99) < (metricsById.get(a.item.id)?.[key] ?? 99) ? b : a));
        bestSplit = {
          kind: "split",
          key,
          label: def.label,
          range,
          impact: range * 2.5,
          summary: `Split your tight top 5 with ${def.label.replace(/\s*\(.*\)\s*$/, "")} (${hiItem.item.name} vs ${loItem.item.name} differ by ${range.toFixed(1)}/10)`,
          action: { key, importance: 6 },
        };
      }
    }
    if (bestSplit) candidates.push(bestSplit);
  }

  // Deduplicate by metric key (keeping highest impact per metric) and pick top diverse suggestions
  candidates.sort((a, b) => b.impact - a.impact);
  const picked = [];
  const seenKeys = new Set();
  for (const c of candidates) {
    if (seenKeys.has(c.key)) continue;
    seenKeys.add(c.key);
    picked.push(c);
    if (picked.length >= maxSuggestions) break;
  }
  return picked;
}

// Explains the single metric holding one specific country back the most (counterfactual without it).
export function countryBottleneck(metrics, metricDefs, prefs, currentScore) {
  if (currentScore == null) return null;
  const activeKeys = Object.keys(metricDefs).filter(k => (prefs[k]?.importance || 0) > 0 && metrics[k] != null);
  if (activeKeys.length < 2) return null;

  let best = null;
  for (const key of activeKeys) {
    const nextPrefs = { ...prefs, [key]: { ...prefs[key], importance: 0 } };
    const { score: withoutScore } = scoreMetrics(metrics, metricDefs, nextPrefs);
    if (withoutScore == null) continue;
    const lift = withoutScore - currentScore;
    if (lift >= 6 && (!best || lift > best.lift)) {
      const curImp = prefs[key].importance;
      best = {
        key,
        label: metricDefs[key].label,
        lift,
        withoutScore,
        curImp,
        nextImp: STEP_DOWN[curImp] ?? 0,
      };
    }
  }
  return best;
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
