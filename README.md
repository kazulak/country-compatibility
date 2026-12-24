# Country & University Compass

A small, just-for-fun static website: move a few sliders, filter by region or dealbreakers, and compare up to 3 of 121 countries and territories (plus 94 well-known universities) side by side.

**Live site:** https://kazulak.github.io/country-compatibility/

> **This is a toy, not a research tool.** 26 of the 32 country metrics come from public datasets (with real proxy limits); the remaining 6 are subjective estimates written by hand. Please read the [Limitations](#limitations) before taking anything here seriously.

## Pages

- **Country Compass** (`docs/index.html`): ranks 121 countries & territories on 32 lifestyle metrics (climate, cost, safety, governance, visas, work hours…), with persona presets, a short quiz, Region / Advisory / Coastal filters, a real-world raw-value snapshot strip, shareable 3-country side-by-side **Compare** tab, travel advisory banners, official immigration portal links, and an interactive world map.
- **University Compass** (`docs/academic.html`): ranks 94 real universities (all linked to host-country profiles, including Hong Kong) with verified official university websites and approximate Shanghai (ARWU) ranks.
- **How it works** (`docs/about.html`): the scoring formula, every metric and public dataset source/conversion, data age, and known limitations.
- **All data** (`docs/table.html`): every number the site uses, sortable, with CSV download including per-value sources.

Settings are kept in the page URL, so **Copy link** shares your exact setup. Every country has a **Report an error** link that opens a pre-filled GitHub issue.

## Limitations

**Country data**
- **26 of 32 metrics use public datasets** compiled in `docs/data/indicators.json` (95.5% coverage across 120 countries), each showing its source, raw value, and year:
  - **World Bank WDI (11 metrics + population & GDP/cap):** safety (homicide rate), air quality (PM2.5), internet access (% online), income level (GDP per capita, PPP), health (life expectancy), cost of living (PPP/FX price level on latest common year), forest cover, internal freshwater per capita, LPI transport infrastructure, Human Capital Index, and public education spending (% GDP). Taiwan is absent from WDI and uses official ROC Taiwan / IMF WEO figures with identical formulas.
  - **World Bank WGI (2 metrics):** Government Effectiveness (bureaucracy ease) and Regulatory Quality.
  - **World Bank ICP 2021 (2 metrics):** Restaurants & Hotels price level and Housing & Utilities price level (market USD).
  - **Open-Meteo ERA5 Reanalysis 2019–2023 (4 metrics):** capital-city mean temperature, seasonal temperature swing, relative humidity, and sunshine hours.
  - **CIA World Factbook (2 metrics):** maritime coastline length/density (landlocked = 0) and highest/mean elevation.
  - **Our World in Data / ILOSTAT / EF EPI (5 metrics):** World Happiness Report 2026 (Cantril Ladder), V-Dem Civil Liberties Index 2026, UNU-WIDER total tax + social contributions (% GDP), ILOSTAT mean weekly hours worked, and EF English Proficiency Index 2026 (+ 7 native English-speaking countries).
- **Every indicator is a proxy with real limits:** capital weather doesn't represent large countries; homicide rates miss war, terrorism and petty crime; economy-wide price levels miss expat rents in cities like Singapore; ILO weekly hours include part-time workers; public education spending (% GDP) is not private daycare/tuition cost. Converting raw values to 0–10 uses fixed anchor points chosen by hand (see `tools/fetch_indicators.py` and `docs/about.html#open-data`).
- **6 metrics have no single honest global open dataset and remain subjective 0–10 estimates:** `visa_difficulty`, `pace_of_life`, `foreigner_friendliness`, `walkability_transit`, `phd_stipend_ppp`, and `academic_satisfaction` (plus fallback estimates where a country is missing from an indicator dataset).
- **70 countries & territories are "curated"**: their profiles, visa notes (verified 2026), official immigration portal links, pros/cons, and subjective estimates were researched individually (including Hong Kong, linking HKU/HKUST/CUHK).
- **51 countries are "template" countries**: they get country-specific values for all 26 public indicators, while their text and the 6 subjective metrics come from 14 regional templates. They are hidden by default and marked "Template" in the UI.
- **Travel & conflict advisories:** 15 countries with major conflict/safety warnings carry a warning banner sourced from U.S. Department of State Travel Advisories (2026). Always check live official advisories.
- Capitals, currencies and languages are verified reference facts (2026). City lists are major cities. There are no city-level scores.

**University data**
- Only real universities are listed. There are **no research groups, departments or subject rankings**.
- ARWU ranks are **approximate**, recalled from roughly the 2023 edition and not re-verified. Positions beyond 100 are shown as bands. Check [shanghairanking.com](https://www.shanghairanking.com/) for real figures.
- Every other university metric is **copied from the host country** (safety, price level, work hours, and English proficiency from public datasets; stipend and visa ease from estimates). All 94 universities have verified official homepages and host-country links.

**In general**
- The scoring model is a simple weighted average (see `docs/js/engine.js`). It isn't validated against anything.
- Use this for inspiration and fun. For real decisions, use official government visa portals, travel advisories and the institutions themselves.

## Project structure

```
docs/                    # the whole site (served by GitHub Pages from /docs)
├── index.html           # Country Compass (controls generated from js/metrics.js)
├── academic.html        # University Compass
├── about.html           # How it works & limitations
├── table.html           # All data
├── style.css            # app pages
├── pages.css            # about + table pages
├── js/
│   ├── engine.js        # shared scoring, URL state, helpers
│   ├── metrics.js       # single source of truth for metric sections, definitions, data loading
│   ├── map.js           # world map (d3 + world-atlas, loaded from jsDelivr)
│   ├── life.js          # country page (rankings, details, raw snapshot, compare tab, quiz)
│   ├── academic.js      # university page
│   └── table.js         # data table page
└── data/
    ├── countries.json   # 70 curated countries, 51 template countries, 14 regional templates
    ├── indicators.json  # 26 public-dataset indicators + facts (refreshed by tools/fetch_indicators.py)
    └── universities.json
tools/
├── fetch_indicators.py  # refreshes live World Bank WDI/WGI/ICP, OWID, and ILOSTAT indicators
└── supplements.json     # cited static supplements (EF EPI 2026 + official ROC Taiwan / IMF values)
tests/
├── test_data.py         # data, schema, CSS var, and transform checks (Python unittest)
└── test_engine.mjs      # zero-dependency Node ESM unit tests for engine.js & metrics.js
.github/workflows/ci.yml # runs Python tests, Node JS tests, and local HTTP smoke test on push/PR
```

There is no build step and nothing to install. The map loads d3, topojson-client and the Natural Earth 50m atlas from jsDelivr, so it needs an internet connection. Everything else works offline.

## Running locally

The pages load JSON with `fetch`, so serve the folder over HTTP rather than opening the file directly:

```bash
python -m http.server 8000 -d docs
# open http://localhost:8000/
```

Run the test suites (zero external dependencies):

```bash
python -m unittest discover tests -v
node --test tests/test_engine.mjs
```

## Editing data

- **Refresh live indicators:** `python tools/fetch_indicators.py` (needs internet, standard library only), then run the tests.
- **Improve a template country:** in `countries.json`, change its `"quality"` to `"curated"`, remove `"template"`, and add its own `summary`, `overview`, `visaInfo`, `pros`, `cons` and all 32 `metrics`. The tests check that nothing is missing.
- **Metric direction:** most metrics are "higher is better". `visa_difficulty`, `english_barrier` and `bureaucracy_difficulty` store *difficulty* (higher is worse). The page inverts them for display. `cost_of_living`, `tax_burden`, `work_culture`, `pace_of_life`, `warm_weather`, `seasonal_variety` and `humidity_level` are compared against your slider target rather than maximised.

## License

MIT, see [LICENSE](LICENSE).
