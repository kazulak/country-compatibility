"""Fetch open country indicators from public APIs/datasets and write docs/data/indicators.json.

Usage:
  python tools/fetch_indicators.py                 # refresh live WB WDI, WGI, ICP, OWID, ILOSTAT + supplements
  python tools/fetch_indicators.py --refresh-geo   # also re-fetch Open-Meteo ERA5 climatology & CIA Factbook

Needs internet access; Python 3.8+ standard library only.

Each metric maps raw values onto 0-10 using FIXED anchor points (never min/max of the current
sample), so a country's score only changes when its own raw value changes.
"""
import argparse
import csv
import datetime
import io
import json
import math
import pathlib
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
COUNTRIES = ROOT / "docs" / "data" / "countries.json"
SUPPLEMENTS = ROOT / "tools" / "supplements.json"
OUTPUT = ROOT / "docs" / "data" / "indicators.json"
MIN_YEAR = 2015
MAX_YEAR = datetime.date.today().year
UA = {"User-Agent": "country-compatibility/2.0"}


def clamp10(x):
    return round(min(10.0, max(0.0, x)), 1)


def linear(lo, hi):
    """lo maps to 0, hi maps to 10 (hi may be below lo for 'lower is better')."""
    return lambda v: clamp10(10.0 * (v - lo) / (hi - lo))


def safe_log_scale(lo, hi):
    """Log scale where lo -> 0 and hi -> 10 (lo > 0, hi > 0, lo != hi)."""
    denom = math.log(hi / lo)

    def _fn(v):
        if v <= 0:
            return 0.0 if hi > lo else 10.0
        return clamp10(10.0 * math.log(v / lo) / denom)

    return _fn


# ---- Live World Bank WDI + WGI indicators ----
WB_METRICS = {
    "safety": {
        "source": "World Bank, WDI",
        "shortSource": "WB",
        "sourceUrl": "https://data.worldbank.org/indicator/VC.IHR.PSRC.P5",
        "license": "CC BY 4.0",
        "indicators": ["VC.IHR.PSRC.P5"],
        "measure": "Intentional homicides per 100,000 people",
        "unit": "per 100k",
        "transform": "Log scale: 0 homicides = 10, 50 or more = 0.",
        "score": lambda h: clamp10(10.0 * (1.0 - math.log10(1.0 + max(0.0, h)) / math.log10(51.0))),
    },
    "air_quality": {
        "source": "World Bank, WDI",
        "shortSource": "WB",
        "sourceUrl": "https://data.worldbank.org/indicator/EN.ATM.PM25.MC.M3",
        "license": "CC BY 4.0",
        "indicators": ["EN.ATM.PM25.MC.M3"],
        "measure": "PM2.5 air pollution, mean annual exposure",
        "unit": "µg/m³",
        "transform": "5 µg/m³ (WHO guideline) = 10, 50 or more = 0, linear.",
        "score": linear(50.0, 5.0),
    },
    "internet_speed": {
        "source": "World Bank, WDI",
        "shortSource": "WB",
        "sourceUrl": "https://data.worldbank.org/indicator/IT.NET.USER.ZS",
        "license": "CC BY 4.0",
        "indicators": ["IT.NET.USER.ZS"],
        "measure": "Individuals using the internet",
        "unit": "% of population",
        "transform": "Share online divided by 10 (100% = 10). Measures access, not speed.",
        "score": lambda pct: clamp10(pct / 10.0),
    },
    "local_job_market": {
        "source": "World Bank, WDI",
        "shortSource": "WB",
        "sourceUrl": "https://data.worldbank.org/indicator/NY.GDP.PCAP.PP.CD",
        "license": "CC BY 4.0",
        "indicators": ["NY.GDP.PCAP.PP.CD"],
        "measure": "GDP per capita, PPP (income level)",
        "unit": "international $",
        "transform": "Log scale: $2,000 = 0, $100,000 or more = 10. Economy-wide average, not wages.",
        "score": safe_log_scale(2000.0, 100000.0),
    },
    "healthcare_quality": {
        "source": "World Bank, WDI",
        "shortSource": "WB",
        "sourceUrl": "https://data.worldbank.org/indicator/SP.DYN.LE00.IN",
        "license": "CC BY 4.0",
        "indicators": ["SP.DYN.LE00.IN"],
        "measure": "Life expectancy at birth",
        "unit": "years",
        "transform": "55 years = 0, 85 years = 10, linear. Health outcome, not direct healthcare quality.",
        "score": linear(55.0, 85.0),
    },
    "cost_of_living": {
        "source": "World Bank, WDI",
        "shortSource": "WB",
        "sourceUrl": "https://data.worldbank.org/indicator/PA.NUS.PPP",
        "license": "CC BY 4.0",
        "indicators": ["PA.NUS.PPP", "PA.NUS.FCRF"],
        "measure": "Price level ratio (PPP conversion factor / market exchange rate; USA = 1)",
        "unit": "× US prices",
        "transform": "Log scale: 0.2 × US prices = 0 (cheap), 1.2 × = 10 (expensive). Matched on latest common year.",
        "score": safe_log_scale(0.2, 1.2),
    },
    "nature_forests_greenery": {
        "source": "World Bank, WDI",
        "shortSource": "WB",
        "sourceUrl": "https://data.worldbank.org/indicator/AG.LND.FRST.ZS",
        "license": "CC BY 4.0",
        "indicators": ["AG.LND.FRST.ZS"],
        "measure": "Forest area",
        "unit": "% of land area",
        "transform": "0% = 0, 60% or more = 10, linear. Counts forest only, not parks or mountains.",
        "score": linear(0.0, 60.0),
    },
    "nature_lakes_rivers": {
        "source": "World Bank, WDI",
        "shortSource": "WB",
        "sourceUrl": "https://data.worldbank.org/indicator/ER.H2O.INTR.PC",
        "license": "CC BY 4.0",
        "indicators": ["ER.H2O.INTR.PC"],
        "measure": "Renewable internal freshwater resources per capita",
        "unit": "m³/person",
        "transform": "Log scale: 10 m³/person = 0, 50,000+ m³/person = 10. Internal flows only.",
        "score": safe_log_scale(10.0, 50000.0),
    },
    "road_quality": {
        "source": "World Bank, WDI",
        "shortSource": "WB",
        "sourceUrl": "https://data.worldbank.org/indicator/LP.LPI.INFR.XQ",
        "license": "CC BY 4.0",
        "indicators": ["LP.LPI.INFR.XQ"],
        "measure": "Logistics Performance Index: trade and transport infrastructure quality (1-5)",
        "unit": "1-5 index",
        "transform": "1.5 = 0, 4.5 or higher = 10, linear.",
        "score": linear(1.5, 4.5),
    },
    "childcare_quality": {
        "source": "World Bank, WDI",
        "shortSource": "WB",
        "sourceUrl": "https://data.worldbank.org/indicator/HD.HCI.OVRL",
        "license": "CC BY 4.0",
        "indicators": ["HD.HCI.OVRL"],
        "measure": "Human Capital Index (early child health + learning-adjusted schooling, 0-1)",
        "unit": "0-1 index",
        "transform": "0.35 = 0, 0.85 or higher = 10, linear.",
        "score": linear(0.35, 0.85),
    },
    "childcare_education_cost": {
        "source": "World Bank, WDI",
        "shortSource": "WB",
        "sourceUrl": "https://data.worldbank.org/indicator/SE.XPD.TOTL.GD.ZS",
        "license": "CC BY 4.0",
        "indicators": ["SE.XPD.TOTL.GD.ZS"],
        "measure": "Government expenditure on education (% of GDP)",
        "unit": "% of GDP",
        "transform": "1% of GDP = 0, 7% or more = 10, linear. Measures public spending, not private tuition.",
        "score": linear(1.0, 7.0),
    },
    "bureaucracy_difficulty": {
        "source": "World Bank, WGI",
        "shortSource": "WGI",
        "sourceUrl": "https://www.worldbank.org/en/publication/worldwide-governance-indicators",
        "license": "CC BY 4.0",
        "indicators": ["GOV_WGI_GE.EST"],
        "wbSource": 3,
        "invertedInSite": True,
        "measure": "Government Effectiveness estimate (-2.5 weak to +2.5 strong)",
        "unit": "WGI estimate",
        "transform": "Inverted linear (stored as difficulty): +2.5 = 0 (easiest), -2.5 = 10 (hardest).",
        "score": linear(2.5, -2.5),
    },
    "ease_of_doing_business": {
        "source": "World Bank, WGI",
        "shortSource": "WGI",
        "sourceUrl": "https://www.worldbank.org/en/publication/worldwide-governance-indicators",
        "license": "CC BY 4.0",
        "indicators": ["GOV_WGI_RQ.EST"],
        "wbSource": 3,
        "measure": "Regulatory Quality estimate (-2.5 weak to +2.5 strong)",
        "unit": "WGI estimate",
        "transform": "-2.5 = 0, +2.5 = 10, linear.",
        "score": linear(-2.5, 2.5),
    },
    "largest_city_scale": {
        "source": "World Bank, WDI",
        "shortSource": "WB",
        "sourceUrl": "https://data.worldbank.org/indicator/EN.URB.LCTY",
        "license": "CC BY 4.0",
        "indicators": ["EN.URB.LCTY"],
        "measure": "Population in the largest urban agglomeration",
        "unit": "people",
        "transform": "Log scale: 100k or fewer = 0 (small town), 1M = 5 (mid-size), 10M+ = 10 (megacity).",
        "score": safe_log_scale(100000.0, 10000000.0),
    },
    "countryside_space": {
        "source": "World Bank, WDI",
        "shortSource": "WB",
        "sourceUrl": "https://data.worldbank.org/indicator/EN.POP.DNST",
        "license": "CC BY 4.0",
        "indicators": ["EN.POP.DNST"],
        "measure": "Population density (people per sq. km of land area)",
        "unit": "people/km²",
        "transform": "Inverted log scale: 3 people/km² or fewer = 10 (vast countryside), 3,000+ = 0 (dense city-state).",
        "score": safe_log_scale(3000.0, 3.0),
    },
}

ICP_METRICS = {
    "dining_food_cost": {
        "series": "1111000",
        "source": "World Bank ICP 2021 — Restaurants and Hotels (Series 1111000, PX.WL)",
        "shortSource": "ICP",
        "sourceUrl": "https://api.worldbank.org/v2/sources/90/country/all/series/1111000/classification/PX.WL/time/YR2021?format=json&per_page=1000",
        "license": "CC BY 4.0",
        "measure": "Restaurants & Hotels price level index (World = 100, market USD)",
        "unit": "index (World=100)",
        "transform": "Log scale: PLI 25 = 10 (cheapest), PLI 250 = 0 (most expensive).",
        "score": safe_log_scale(250.0, 25.0),
    },
    "housing_affordability": {
        "series": "9060000",
        "source": "World Bank ICP 2021 — Housing & Utilities (Series 9060000, PX.WL)",
        "shortSource": "ICP",
        "sourceUrl": "https://api.worldbank.org/v2/sources/90/country/all/series/9060000/classification/PX.WL/time/YR2021?format=json&per_page=1000",
        "license": "CC BY 4.0",
        "measure": "Actual housing, water, electricity, gas and fuels price level index (World = 100, market USD)",
        "unit": "index (World=100)",
        "transform": "Log scale: PLI 15 = 10 (cheapest), PLI 300 = 0 (most expensive).",
        "score": safe_log_scale(300.0, 15.0),
    },
}

WB_FACTS = {
    "population": {"indicator": "SP.POP.TOTL", "measure": "Population"},
    "gdpPerCapitaPPP": {"indicator": "NY.GDP.PCAP.PP.CD", "measure": "GDP per capita, PPP (current international $)"},
    "urbanPct": {"indicator": "SP.URB.TOTL.IN.ZS", "measure": "Urban population (% of total)"},
}


def fetch_json(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=120) as res:
        return json.load(res)


def fetch_csv_rows(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=120) as res:
        text = res.read().decode("utf-8-sig")
    return list(csv.DictReader(io.StringIO(text)))


def fetch_wb_series(code, wb_source=None):
    """Returns {iso3: {year: value}} for years >= MIN_YEAR, validating single-page response."""
    extra = f"&source={wb_source}" if wb_source else ""
    url = f"https://api.worldbank.org/v2/country/all/indicator/{code}?format=json&date={MIN_YEAR}:{MAX_YEAR}&per_page=20000{extra}"
    payload = fetch_json(url)
    if len(payload) < 2 or not payload[1]:
        raise RuntimeError(f"{code}: no data ({payload[0]})")
    pages = int(payload[0].get("pages", 1))
    if pages > 1:
        raise RuntimeError(f"{code}: paginated response ({pages} pages), increase per_page or paginate")
    out = {}
    for row in payload[1]:
        val = row.get("value")
        if val is None:
            continue
        iso = row.get("countryiso3code") or ""
        name = (row.get("country") or {}).get("value", "")
        if not iso:
            if name == "Taiwan, China":
                iso = "TWN"
            elif name == "Kosovo":
                iso = "XKX"
            else:
                continue
        year = int(row["date"])
        if MIN_YEAR <= year <= MAX_YEAR:
            out.setdefault(iso, {})[year] = float(val)
    return out


def fetch_icp_series(url):
    """Returns {iso3: (value, 2021)} from World Bank ICP source 90."""
    payload = fetch_json(url)
    rows = payload.get("source", {}).get("data", [])
    out = {}
    for row in rows:
        val = row.get("value")
        if val is None:
            continue
        vars_map = {v["concept"]: v["id"] for v in row.get("variable", [])}
        iso = vars_map.get("Country")
        if iso and float(val) > 0:
            out[iso] = (float(val), 2021)
    return out


def fetch_ilostat_hours():
    """Returns {iso3: (hours, year)} from ILOSTAT HOW_2EMP_SEX_NB_A (excluding future projections)."""
    url = f"https://rplumber.ilo.org/data/indicator/?id=HOW_2EMP_SEX_NB_A&sex=SEX_T&timefrom={MIN_YEAR}&format=.csv"
    rows = fetch_csv_rows(url)
    by_iso = {}
    max_obs_year = min(MAX_YEAR - 1, 2025)
    for r in rows:
        iso = r.get("ref_area") or ""
        yr_s = r.get("time") or ""
        val_s = r.get("obs_value") or ""
        if not iso or not yr_s or not val_s:
            continue
        yr = int(yr_s)
        if MIN_YEAR <= yr <= max_obs_year:
            by_iso.setdefault(iso, {})[yr] = float(val_s)
    return {iso: latest_value(series) for iso, series in by_iso.items() if series}


def latest_value(series_by_year):
    if not series_by_year:
        return None
    year = max(series_by_year)
    return series_by_year[year], year


def latest_common_ratio(ppp_by_year, fx_by_year):
    """Compute PPP / market FX on the most recent common year >= MIN_YEAR."""
    common = sorted(set(ppp_by_year) & set(fx_by_year), reverse=True)
    for year in common:
        ppp = ppp_by_year[year]
        fx = fx_by_year[year]
        if ppp > 0 and fx > 0:
            return ppp / fx, year
    return None


def main():
    parser = argparse.ArgumentParser(description="Refresh docs/data/indicators.json from open data APIs.")
    parser.parse_args()

    countries = json.loads(COUNTRIES.read_text(encoding="utf-8"))["countries"]
    existing = json.loads(OUTPUT.read_text(encoding="utf-8")) if OUTPUT.exists() else {"meta": {"metrics": {}}, "countries": {}}
    supplements = json.loads(SUPPLEMENTS.read_text(encoding="utf-8")) if SUPPLEMENTS.exists() else {}

    # 1. World Bank WDI + WGI
    series = {}
    needed = set()
    for m in WB_METRICS.values():
        wb_src = m.get("wbSource")
        for code in m["indicators"]:
            needed.add((code, wb_src))
    for f in WB_FACTS.values():
        needed.add((f["indicator"], None))

    for code, wb_src in sorted(needed, key=lambda x: (x[1] or 0, x[0])):
        print(f"fetching World Bank {code}" + (f" (source={wb_src})" if wb_src else ""))
        series[(code, wb_src)] = fetch_wb_series(code, wb_src)

    # 2. World Bank ICP 2021
    icp_data = {}
    for key, spec in ICP_METRICS.items():
        print(f"fetching World Bank ICP {key}")
        icp_data[key] = fetch_icp_series(spec["sourceUrl"])

    # 3. OWID CSVs (WHR, V-Dem, UNU-WIDER GRD)
    owid_specs = {
        "happiness_index": (
            "https://ourworldindata.org/grapher/happiness-cantril-ladder.csv?v=1&csvType=full&useColumnShortNames=true",
            "cantril_ladder_score",
            clamp10,
        ),
        "social_tolerance": (
            "https://ourworldindata.org/grapher/human-rights-index-vdem.csv?v=1&csvType=full&useColumnShortNames=true",
            None,
            lambda v: clamp10(v * 10.0),
        ),
        "tax_burden": (
            "https://ourworldindata.org/grapher/tax-revenues-as-a-share-of-gdp-unu-wider.csv?v=1&csvType=full&useColumnShortNames=true",
            "tax_inc_sc",
            linear(0.0, 45.0),
        ),
    }
    owid_data = {}
    for key, (url, col, _) in owid_specs.items():
        print(f"fetching OWID {key}")
        rows = fetch_csv_rows(url)
        col_name = col or [c for c in rows[0].keys() if c not in ("Entity", "Code", "Year", "entity", "code", "year")][0]
        by_iso = {}
        for r in rows:
            iso = r.get("Code") or r.get("code") or ""
            if iso == "OWID_KOS":
                iso = "XKX"
            raw_s = r.get(col_name)
            yr_s = r.get("Year") or r.get("year")
            if not iso or not raw_s or not yr_s:
                continue
            yr = int(yr_s)
            if MIN_YEAR <= yr <= MAX_YEAR:
                by_iso.setdefault(iso, {})[yr] = float(raw_s)
        owid_data[key] = by_iso

    # 4. ILOSTAT weekly working hours
    print("fetching ILOSTAT work_culture")
    ilo_hours = fetch_ilostat_hours()
    work_scorer = linear(25.0, 50.0)

    # Preserve cached static/geo metrics (Open-Meteo ERA5, CIA Factbook) from existing indicators.json
    out_countries = existing.get("countries", {})
    meta_metrics = existing.get("meta", {}).get("metrics", {})
    for key, m in WB_METRICS.items():
        meta_metrics[key] = {
            k: m[k]
            for k in ("source", "shortSource", "sourceUrl", "license", "indicators", "measure", "unit", "transform")
        }
        meta_metrics[key]["invertedInSite"] = bool(m.get("invertedInSite", False))
    for key, m in ICP_METRICS.items():
        meta_metrics[key] = {
            k: m[k]
            for k in ("source", "shortSource", "sourceUrl", "license", "measure", "unit", "transform")
        }
        meta_metrics[key]["indicators"] = [f"ICP.{m['series']}"]
        meta_metrics[key]["invertedInSite"] = False

    for c in countries:
        cid, iso = c["id"], c["iso3"]
        entry = out_countries.setdefault(cid, {"metrics": {}, "facts": {}})
        for key, m in WB_METRICS.items():
            wb_src = m.get("wbSource")
            if key == "cost_of_living":
                res = latest_common_ratio(series[("PA.NUS.PPP", None)].get(iso, {}), series[("PA.NUS.FCRF", None)].get(iso, {}))
            else:
                res = latest_value(series[(m["indicators"][0], wb_src)].get(iso, {}))
            if res is not None:
                val, yr = res
                entry["metrics"][key] = {"raw": round(val, 2), "year": yr, "score": m["score"](val)}
        for key, m in ICP_METRICS.items():
            res = icp_data[key].get(iso)
            if res is not None:
                val, yr = res
                entry["metrics"][key] = {"raw": round(val, 2), "year": yr, "score": m["score"](val)}
        for fkey, f in WB_FACTS.items():
            res = latest_value(series[(f["indicator"], None)].get(iso, {}))
            if res is not None:
                val, yr = res
                out_val = round(val, 1) if fkey == "urbanPct" else round(val)
                entry["facts"][fkey] = {"value": out_val, "year": yr, "source": "World Bank"}
        for key, (_, _, scorer) in owid_specs.items():
            res = latest_value(owid_data[key].get(iso, {}))
            if res is not None:
                val, yr = res
                entry["metrics"][key] = {"raw": round(val, 2), "year": yr, "score": scorer(val)}
        if iso in ilo_hours and ilo_hours[iso] is not None:
            val, yr = ilo_hours[iso]
            entry["metrics"]["work_culture"] = {"raw": round(val, 2), "year": yr, "score": work_scorer(val)}

    # 5. Apply verified supplements from tools/supplements.json (EF EPI + Taiwan official ROC/IMF stats)
    if "english_barrier" in supplements:
        meta_metrics["english_barrier"] = supplements["english_barrier"]["meta"]
        for cid, val in supplements["english_barrier"]["countries"].items():
            if cid in out_countries:
                out_countries[cid]["metrics"]["english_barrier"] = val
    if "taiwan_official" in supplements and "taiwan" in out_countries:
        for key, val in supplements["taiwan_official"]["metrics"].items():
            out_countries["taiwan"]["metrics"].setdefault(key, val)
        for fkey, val in supplements["taiwan_official"]["facts"].items():
            out_countries["taiwan"]["facts"].setdefault(fkey, val)
    for mkey, cmap in supplements.get("city_countryside_fallbacks", {}).items():
        for cid, val in cmap.items():
            if cid in out_countries:
                out_countries[cid]["metrics"].setdefault(mkey, val)

    doc = {
        "meta": {
            **existing.get("meta", {}),
            "retrieved": datetime.date.today().isoformat(),
            "minYear": MIN_YEAR,
            "metrics": meta_metrics,
        },
        "countries": out_countries,
    }
    OUTPUT.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    covered = sum(len(v["metrics"]) for v in out_countries.values())
    total = len(countries) * len(meta_metrics)
    print(f"wrote {OUTPUT.relative_to(ROOT)}: {len(out_countries)} countries, {covered}/{total} metric values ({100 * covered / total:.1f}%)")


if __name__ == "__main__":
    main()
