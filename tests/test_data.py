"""Integrity, consistency, and transform checks for Country Compass.
Run: python -m unittest discover tests
"""
import json
import pathlib
import re
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
DATA = DOCS / "data"
sys.path.insert(0, str(ROOT / "tools"))

import fetch_indicators  # noqa: E402

METRIC_KEYS = {
    "warm_weather", "seasonal_variety", "nature_mountains", "nature_lakes_rivers", "nature_sea_beaches",
    "nature_forests_greenery", "cost_of_living", "housing_affordability", "tax_burden", "visa_difficulty",
    "pace_of_life", "social_tolerance", "safety", "healthcare_quality", "english_barrier",
    "walkability_transit", "internet_speed", "work_culture", "humidity_level", "air_quality",
    "sunshine_hours", "childcare_education_cost", "dining_food_cost", "bureaucracy_difficulty",
    "foreigner_friendliness", "road_quality", "local_job_market", "phd_stipend_ppp",
    "academic_satisfaction", "happiness_index", "ease_of_doing_business", "childcare_quality",
}


def load(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


class CountriesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = load("countries.json")
        cls.countries = cls.doc["countries"]
        cls.templates = cls.doc["templates"]

    def assert_metrics(self, owner, metrics):
        self.assertEqual(set(metrics), METRIC_KEYS, owner)
        for key, value in metrics.items():
            self.assertTrue(0 <= value <= 10, f"{owner}.{key}={value}")

    def test_unique_ids_iso3_and_map_ids(self):
        ids = [c["id"] for c in self.countries]
        iso3s = [c["iso3"] for c in self.countries]
        map_ids = [c["mapId"] for c in self.countries]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(len(iso3s), len(set(iso3s)))
        self.assertEqual(len(map_ids), len(set(map_ids)))
        for c in self.countries:
            self.assertRegex(c["iso3"], r"^[A-Z]{3}$", c["id"])
            self.assertTrue(c["mapId"], c["id"])

    def test_curated_countries_are_complete(self):
        curated = [c for c in self.countries if c["quality"] == "curated"]
        self.assertGreaterEqual(len(curated), 20)
        for c in curated:
            self.assertNotIn("template", c, f"curated country {c['id']} must not have template")
            for field in ("summary", "overview", "visaInfo", "pros", "cons"):
                self.assertTrue(c[field], f"{c['id']}.{field}")
            self.assertTrue(c.get("officialPortal", {}).get("url", "").startswith("https://"), f"{c['id']}.officialPortal")
            self.assert_metrics(c["id"], c["metrics"])
            if "personas" in c:
                for pkey, pval in c["personas"].items():
                    for field in ("summary", "overview", "pros", "cons"):
                        self.assertTrue(pval.get(field), f"{c['id']}.personas.{pkey}.{field}")

    def test_template_countries_carry_no_own_scores_or_text(self):
        used_templates = set()
        for c in self.countries:
            if c["quality"] == "template":
                self.assertIn(c["template"], self.templates, c["id"])
                used_templates.add(c["template"])
                for field in ("metrics", "summary", "overview", "pros", "cons", "visaInfo"):
                    self.assertNotIn(field, c, f"template country {c['id']} must not override {field}")
        self.assertEqual(used_templates, set(self.templates), "all templates should be used")

    def test_templates_have_full_metrics(self):
        for key, t in self.templates.items():
            self.assertTrue(t.get("label"), key)
            self.assert_metrics(key, t["metrics"])

    def test_advisories_are_well_formed(self):
        for c in self.countries:
            if "advisory" in c:
                adv = c["advisory"]
                for field in ("level", "note", "source", "url"):
                    self.assertTrue(adv.get(field), f"{c['id']}.advisory.{field}")
                self.assertTrue(adv["url"].startswith("https://"), f"{c['id']}.advisory.url")

    def test_no_placeholder_facts(self):
        for c in self.countries:
            facts = c["facts"]
            self.assertTrue(facts["capital"] and facts["currency"], c["id"])
            self.assertNotIn("National Language", facts["languages"], c["id"])
            self.assertTrue(c["cities"], c["id"])
            self.assertLessEqual(len(c["cities"]), 8, c["id"])

    def test_every_country_has_a_known_quality(self):
        valid_regions = {"Europe", "Asia", "Americas", "Middle East", "Africa", "Oceania"}
        for c in self.countries:
            self.assertIn(c["quality"], {"curated", "template"}, c["id"])
            self.assertIn(c.get("region"), valid_regions, c["id"])
            if "officialPortal" in c:
                self.assertTrue(c["officialPortal"].get("label"), c["id"])
                self.assertTrue(c["officialPortal"].get("url", "").startswith("https://"), c["id"])


class UniversitiesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.universities = load("universities.json")["universities"]
        cls.country_ids = {c["id"] for c in load("countries.json")["countries"]}

    def test_only_universities_no_generated_entities(self):
        allowed = {"id", "name", "city", "country", "countryId", "arwuRank", "arwuBand", "url"}
        for u in self.universities:
            self.assertEqual(set(u), allowed, u["id"])
            self.assertTrue(u["url"].startswith("https://"), f"{u['id']}.url")
            self.assertNotRegex(u["name"], r"State University|Research Group|Laboratory of|Institute for ", u["id"])

    def test_unique_ids(self):
        ids = [u["id"] for u in self.universities]
        self.assertEqual(len(ids), len(set(ids)))

    def test_country_links_resolve(self):
        for u in self.universities:
            self.assertIsNotNone(u["countryId"], f"{u['id']} missing countryId")
            self.assertIn(u["countryId"], self.country_ids, u["id"])

    def test_rank_band_matches_rank(self):
        for u in self.universities:
            if u["arwuRank"] <= 100:
                self.assertEqual(u["arwuBand"], f"#{u['arwuRank']}", u["id"])
            else:
                lo, hi = (int(x) for x in u["arwuBand"].split("–"))
                self.assertTrue(lo <= u["arwuRank"] <= hi, u["id"])


class IndicatorsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = load("indicators.json")
        cls.meta = cls.doc["meta"]
        cls.country_ids = {c["id"] for c in load("countries.json")["countries"]}

    def test_every_scored_metric_is_a_site_metric_and_documented(self):
        self.assertGreaterEqual(len(self.meta["metrics"]), 20)
        for key, m in self.meta["metrics"].items():
            self.assertIn(key, METRIC_KEYS)
            for field in ("source", "shortSource", "sourceUrl", "license", "measure", "unit", "transform"):
                self.assertTrue(m.get(field), f"{key}.{field}")

    def test_values_are_recent_and_in_range(self):
        min_year = self.meta["minYear"]
        for cid, entry in self.doc["countries"].items():
            self.assertIn(cid, self.country_ids)
            for key, v in entry["metrics"].items():
                self.assertIn(key, self.meta["metrics"], f"{cid}.{key}")
                self.assertTrue(0 <= v["score"] <= 10, f"{cid}.{key}={v['score']}")
                self.assertGreaterEqual(v["year"], min_year, f"{cid}.{key}")
                if v["raw"] is None:
                    self.assertTrue(v.get("note"), f"{cid}.{key} has null raw without note")
                else:
                    self.assertIsInstance(v["raw"], (int, float), f"{cid}.{key}")
            for key, f in entry["facts"].items():
                self.assertIn(key, self.meta["facts"])
                self.assertGreaterEqual(f["year"], min_year)
                self.assertIsInstance(f["value"], (int, float))

    def test_coverage_is_high(self):
        values = sum(len(e["metrics"]) for e in self.doc["countries"].values())
        possible = len(self.country_ids) * len(self.meta["metrics"])
        self.assertGreater(values / possible, 0.90)
        self.assertGreaterEqual(len(self.doc["countries"]["taiwan"]["metrics"]), 18)

    def test_metadata_has_retrieved_date(self):
        self.assertTrue(self.meta.get("retrieved"))


class SiteConsistencyTest(unittest.TestCase):
    def test_css_custom_properties_are_all_defined(self):
        css = (DOCS / "style.css").read_text(encoding="utf-8") + "\n" + (DOCS / "pages.css").read_text(encoding="utf-8")
        defined = set(re.findall(r"(--[\w-]+)\s*:", css))
        used = set(re.findall(r"var\((--[\w-]+)", css))
        for js_file in (DOCS / "js").glob("*.js"):
            used.update(re.findall(r"var\((--[\w-]+)", js_file.read_text(encoding="utf-8")))
        self.assertEqual(used - defined, set(), f"Undefined CSS vars: {used - defined}")

    def test_metrics_sync_between_js_and_tests(self):
        metrics_js = (DOCS / "js" / "metrics.js").read_text(encoding="utf-8")
        section_ids = set(re.findall(r'\{\s*id:\s*"(\w+)"', metrics_js))
        self.assertGreaterEqual(len(section_ids), 5)
        js_keys = set(re.findall(r"^\s{2}(\w+):\s*\{\s*$", metrics_js, re.M))
        self.assertEqual(js_keys, METRIC_KEYS)
        for sec in re.findall(r'section:\s*"(\w+)"', metrics_js):
            self.assertIn(sec, section_ids)
        # Ensure supplements.json is valid and references real countries
        supp = json.loads((ROOT / "tools" / "supplements.json").read_text(encoding="utf-8"))
        c_ids = {c["id"] for c in load("countries.json")["countries"]}
        for cid in supp.get("english_barrier", {}).get("countries", {}):
            self.assertIn(cid, c_ids)

    def test_fetch_transforms_handle_edge_cases(self):
        self.assertEqual(fetch_indicators.clamp10(-5), 0.0)
        self.assertEqual(fetch_indicators.clamp10(12.34), 10.0)
        self.assertEqual(fetch_indicators.linear(0, 100)(50), 5.0)
        self.assertEqual(fetch_indicators.linear(50, 5)(5), 10.0)
        log_fn = fetch_indicators.safe_log_scale(0.2, 1.2)
        self.assertEqual(log_fn(0), 0.0)
        self.assertEqual(log_fn(-1), 0.0)
        self.assertEqual(log_fn(0.2), 0.0)
        self.assertEqual(log_fn(1.2), 10.0)
        self.assertEqual(
            fetch_indicators.latest_common_ratio({2024: 10.0, 2022: 8.0}, {2022: 16.0, 2021: 15.0}),
            (0.5, 2022),
        )
        self.assertIsNone(fetch_indicators.latest_common_ratio({2024: 10.0}, {2024: 0.0}))


if __name__ == "__main__":
    unittest.main()
