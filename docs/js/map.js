/**
 * Country Compass - interactive world map (D3 + world-atlas).
 * Supports coloring by Match % OR any single-metric explorer lens (city size, density, temp, etc.).
 * D3/topojson/atlas are fetched lazily (dynamic import) so a CDN failure only breaks the map.
 *
 * API: createWorldMap(container, { countries, onSelect }) -> { update(rows, { activeId, lens }), resetView() }
 *   rows: [{ country, score, lensValue?, lensText? }]
 *   lens: { id, title, min, max, ticks: [lo, mid, hi] } (defaults to Match % 30..100)
 */
import { escapeHTML } from "./engine.js";

const D3_MODULES = [
  "d3-selection@3.0.0", "d3-transition@3.0.1", "d3-zoom@3.0.0",
  "d3-geo@3.1.1", "d3-array@3.2.4", "d3-scale@4.0.2", "d3-scale-chromatic@3.1.0",
].map(m => `https://cdn.jsdelivr.net/npm/${m}/+esm`);
const TOPOJSON_URL = "https://cdn.jsdelivr.net/npm/topojson-client@3.1.0/+esm";
const ATLAS_URL = "https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json";

const DEFAULT_LENS = { id: "match", title: "Match %", min: 30, max: 100, ticks: ["30%", "65%", "100%"] };
const MICROSTATE_AREA_PX = 20;
const FILL_NOT_INCLUDED = "#4a4a56";
const FILL_NO_DATA = "#222226";

let libsPromise = null;
function loadLibs() {
  if (!libsPromise) {
    libsPromise = (async () => {
      const [d3Parts, topojson, topo] = await Promise.all([
        Promise.all(D3_MODULES.map(url => import(url))),
        import(TOPOJSON_URL),
        fetch(ATLAS_URL).then(r => {
          if (!r.ok) throw new Error(`Map data: HTTP ${r.status}`);
          return r.json();
        }),
      ]);
      const features = topojson.feature(topo, topo.objects.countries).features
        .filter(f => f.properties?.name !== "Antarctica");
      const d3 = Object.assign({}, ...d3Parts);
      return { d3, features };
    })();
    libsPromise.catch(() => { libsPromise = null; });
  }
  return libsPromise;
}

const featureKey = (f) => f.id ?? f.properties?.name;

export function createWorldMap(container, { countries = [], onSelect = () => {} } = {}) {
  const byKey = new Map(countries.filter(c => c.mapId).map(c => [String(c.mapId), c]));
  let rowById = new Map();  // country.id -> { country, score, lensValue, lensText }
  let activeId = null;
  let lens = DEFAULT_LENS;
  let api = null;

  container.classList.add("world-map");
  container.innerHTML = `<div class="map-status" role="status">Loading map…</div>`;

  const ready = loadLibs().then(({ d3, features }) => {
    api = draw(d3, features);
    api.update();
  }).catch(err => {
    console.error("Map failed to load:", err);
    container.innerHTML = `<div class="map-status map-error" role="alert">Could not load the map (${escapeHTML(err.message || err)}).
      The country list still works. <button type="button" class="btn secondary map-retry">Retry</button></div>`;
    container.querySelector(".map-retry")?.addEventListener("click", () => {
      const fresh = createWorldMap(container, { countries, onSelect });
      Object.assign(handle, fresh);
      fresh.update([...rowById.values()], { activeId, lens });
    });
  });

  function draw(d3, features) {
    container.innerHTML = "";
    const svg = d3.select(container).append("svg")
      .attr("class", "map-svg")
      .attr("role", "img")
      .attr("aria-label", "World map of country scores. Use the ranked list to browse countries with a keyboard.");

    svg.append("defs").html(`
      <pattern id="map-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="5" stroke="rgba(0,0,0,0.55)" stroke-width="1.6"></line>
      </pattern>`);

    const zoomLayer = svg.append("g");
    const sphere = zoomLayer.append("path").attr("class", "map-sphere").datum({ type: "Sphere" });
    const landG = zoomLayer.append("g").attr("class", "map-land");
    const hatchG = zoomLayer.append("g").attr("class", "map-hatch-layer");
    const activeG = zoomLayer.append("g").attr("class", "map-active-layer");
    const dotG = zoomLayer.append("g").attr("class", "map-dots");

    const projection = d3.geoNaturalEarth1();
    const path = d3.geoPath(projection);
    const color = d3.scaleSequential(t => d3.interpolateViridis(0.15 + 0.85 * t))
      .domain([lens.min, lens.max]).clamp(true);

    const tooltip = d3.select(container).append("div").attr("class", "map-tooltip").attr("role", "tooltip").attr("hidden", true);

    const countryOf = (f) => byKey.get(String(featureKey(f)));
    const fillOf = (f) => {
      const c = countryOf(f);
      if (!c) return FILL_NO_DATA;
      const row = rowById.get(c.id);
      if (!row) return FILL_NOT_INCLUDED;
      const val = lens.id === "match" ? row.score : row.lensValue;
      return val == null ? FILL_NO_DATA : color(val);
    };

    const paths = landG.selectAll("path").data(features).join("path")
      .attr("class", f => countryOf(f) ? "map-country has-data" : "map-country");
    const templateFeatures = features.filter(f => countryOf(f)?.quality === "template");
    const hatch = hatchG.selectAll("path").data(templateFeatures).join("path").attr("class", "map-template");
    const activePath = activeG.append("path").attr("class", "map-active-outline");

    let microstates = [];
    let dotSel = dotG.selectAll("circle");

    function tooltipHTML(f) {
      const c = countryOf(f);
      if (!c) return `<strong>${escapeHTML(f.properties?.name ?? "Unknown")}</strong><span>No data</span>`;
      const label = c.quality === "template" ? "Template" : "Curated";
      const row = rowById.get(c.id);
      if (!row) {
        return `<strong>${escapeHTML(c.name)}</strong><span>Not included — enable templates</span><em>${label}</em>`;
      }
      const matchLine = row.score == null ? "Match: n/a" : `Match: ${row.score}%`;
      if (lens.id !== "match") {
        const lensLine = row.lensText ? `${escapeHTML(lens.title)}: ${escapeHTML(row.lensText)}` : `${escapeHTML(lens.title)}: n/a`;
        return `<strong>${escapeHTML(c.name)}</strong><span>${lensLine}</span><span>${matchLine}</span><em>${label}</em>`;
      }
      return `<strong>${escapeHTML(c.name)}</strong><span>${matchLine}</span><em>${label}</em>`;
    }

    function showTip(event, f) {
      tooltip.html(tooltipHTML(f)).attr("hidden", null);
      const [x, y] = d3.pointer(event, container);
      const node = tooltip.node();
      const w = node.offsetWidth, h = node.offsetHeight;
      const left = Math.min(Math.max(8, x + 14), Math.max(8, container.clientWidth - w - 8));
      const top = y + 16 + h > container.clientHeight ? Math.max(8, y - h - 12) : y + 16;
      tooltip.style("left", `${left}px`).style("top", `${top}px`);
    }
    const hideTip = () => tooltip.attr("hidden", true);

    paths.on("mouseenter mousemove", (e, f) => showTip(e, f))
      .on("mouseleave", hideTip)
      .on("click", (e, f) => {
        const c = countryOf(f);
        hideTip();
        if (c) onSelect(c.id);
      });

    let k = 1;
    const zoom = d3.zoom().scaleExtent([1, 12]).on("zoom", (e) => {
      k = e.transform.k;
      zoomLayer.attr("transform", e.transform);
      dotSel.attr("r", dotRadius());
      hideTip();
    });
    svg.call(zoom).on("dblclick.zoom", null);
    const dotRadius = () => Math.max(1.5, 4 / k);

    const svgNode = svg.node();
    let width = 0, height = 0;
    function layout() {
      const w = svgNode.clientWidth || container.clientWidth;
      const h = svgNode.clientHeight || container.clientHeight;
      if (w < 10 || h < 10) return false;
      if (w === width && h === height) return true;
      width = w;
      height = h;
      svg.attr("viewBox", `0 0 ${width} ${height}`);
      projection.fitExtent([[6, 6], [width - 6, height - 6]], { type: "Sphere" });
      zoom.extent([[0, 0], [width, height]]).translateExtent([[0, 0], [width, height]]);
      sphere.attr("d", path);
      paths.attr("d", path);
      hatch.attr("d", path);

      microstates = [];
      for (const f of features) {
        const c = countryOf(f);
        if (c && path.area(f) < MICROSTATE_AREA_PX) {
          const [x, y] = path.centroid(f);
          if (Number.isFinite(x) && Number.isFinite(y)) microstates.push({ f, c, x, y });
        }
      }
      dotSel = dotG.selectAll("circle").data(microstates, d => d.c.id)
        .join("circle").attr("class", "map-dot")
        .attr("cx", d => d.x).attr("cy", d => d.y).attr("r", dotRadius());
      dotSel.on("mouseenter mousemove", (e, d) => showTip(e, d.f))
        .on("mouseleave", hideTip)
        .on("click", (e, d) => { hideTip(); onSelect(d.c.id); });
      paintActive();
      paint();
      return true;
    }

    function paint() {
      color.domain([lens.min, lens.max]);
      paths.attr("fill", fillOf);
      dotSel.attr("fill", d => fillOf(d.f));
      updateLegend();
    }
    function paintActive() {
      const f = features.find(ft => countryOf(ft)?.id === activeId);
      activePath.attr("d", f ? path(f) : null).attr("hidden", f ? null : true);
      dotSel.classed("is-active", d => d.c.id === activeId);
    }

    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "map-reset-btn";
    reset.textContent = "Reset view";
    reset.addEventListener("click", resetView);
    container.appendChild(reset);

    const stops = d3.range(0, 1.001, 0.1).map(t => d3.interpolateViridis(0.15 + 0.85 * t)).join(", ");
    const legend = document.createElement("div");
    legend.className = "map-legend";
    legend.innerHTML = `
      <div class="map-legend-ramp">
        <span class="map-legend-title"></span>
        <div class="map-legend-bar" style="background: linear-gradient(to right, ${stops});"></div>
        <div class="map-legend-ticks"><span></span><span></span><span></span></div>
      </div>
      <div class="map-legend-item"><span class="map-swatch map-swatch-template"></span>Template profile (hatched)</div>
      <div class="map-legend-item"><span class="map-swatch" style="background:${FILL_NOT_INCLUDED}"></span>Not included</div>
      <div class="map-legend-item"><span class="map-swatch" style="background:${FILL_NO_DATA}"></span>No data</div>`;
    container.appendChild(legend);

    function updateLegend() {
      legend.querySelector(".map-legend-title").textContent = lens.title;
      const tickEls = legend.querySelectorAll(".map-legend-ticks span");
      const ticks = lens.ticks || [String(lens.min), "", String(lens.max)];
      tickEls.forEach((el, i) => { el.textContent = ticks[i] ?? ""; });
    }

    const resizeObserver = new ResizeObserver(() => layout());
    resizeObserver.observe(svgNode);
    resizeObserver.observe(container);
    layout();

    function resetView() {
      svg.transition().duration(400).call(zoom.transform, d3.zoomIdentity);
    }

    return {
      update() { paintActive(); paint(); },
      resetView,
    };
  }

  const handle = {
    update(rows, opts = {}) {
      rowById = new Map(rows.map(r => [r.country.id, r]));
      activeId = opts.activeId ?? null;
      lens = opts.lens || DEFAULT_LENS;
      if (api) api.update();
    },
    resetView() { api?.resetView(); },
    ready,
  };
  return handle;
}
