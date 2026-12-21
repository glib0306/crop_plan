import json
import os
import threading
import unittest
import urllib.request

from clis_ai import agronomy, optimize, suitability
from clis_ai.server import Handler, ThreadingHTTPServer

REF = json.load(open(os.path.join(os.path.dirname(__file__), "..", "clis_ai", "crop_reference.json")))
CROPS = {c["code"]: dict(c, family_gap_seasons=REF["family_gap_seasons"][c["family"]]) for c in REF["crops"]}
GOOD_MAIZE_SITE = {"ph": 6.5, "temp_mean_c": 25, "rainfall_mm": 800, "frost_risk": False}


class TestSuitability(unittest.TestCase):
    def test_trapezoid(self):
        t = (4.5, 5.8, 7.8, 8.5)
        self.assertEqual(suitability.trapezoid(6.5, t), 1.0)
        self.assertEqual(suitability.trapezoid(4.5, t), 0.0)
        self.assertEqual(suitability.trapezoid(9.0, t), 0.0)
        self.assertAlmostEqual(suitability.trapezoid(5.15, t), 0.5)
        self.assertAlmostEqual(suitability.trapezoid(8.15, t), 0.5)

    def test_maize_ideal_site_is_s1(self):
        r = suitability.evaluate_crop(CROPS["MAIZE"], GOOD_MAIZE_SITE)
        self.assertEqual(r["class"], "S1")
        self.assertEqual(r["score"], 1.0)
        self.assertIsNone(r["limiting_factor"])  # nothing limits a crop at its optimum

    def test_limiting_factor_is_minimum(self):
        site = dict(GOOD_MAIZE_SITE, ph=5.15)  # pH factor 0.5
        r = suitability.evaluate_crop(CROPS["MAIZE"], site)
        self.assertEqual(r["limiting_factor"], "soil_ph")
        self.assertAlmostEqual(r["score"], 0.5)
        self.assertEqual(r["class"], "S3")

    def test_irrigation_offsets_low_rain(self):
        dry = dict(GOOD_MAIZE_SITE, rainfall_mm=450)
        a = suitability.evaluate_crop(CROPS["MAIZE"], dry)["factors"]["rainfall"]
        b = suitability.evaluate_crop(CROPS["MAIZE"], dict(dry, irrigation_available=True))["factors"]["rainfall"]
        self.assertLess(a, b)

    def test_missing_inputs_reported(self):
        out = suitability.recommend({"ph": 6.5}, list(CROPS.values()))
        self.assertIn("rainfall_mm", out["missing_inputs"])
        self.assertIn("temp_mean_c", out["missing_inputs"])
        self.assertLess(out["confidence"], 0.9)

    def test_perennial_winter_kill(self):
        r = suitability.evaluate_crop(CROPS["MANGO"], dict(GOOD_MAIZE_SITE, temp_min_c=-5))
        self.assertEqual(r["class"], "N")


class TestSimplex(unittest.TestCase):
    def test_textbook_lp(self):
        # Hillier & Lieberman Wyndor example: max 3x + 5y; x<=4; 2y<=12; 3x+2y<=18 -> (2, 6), z = 36
        status, x, z = optimize.simplex_max([3, 5], [[1, 0], [0, 2], [3, 2]], [4, 12, 18])
        self.assertEqual(status, "optimal")
        self.assertAlmostEqual(x[0], 2)
        self.assertAlmostEqual(x[1], 6)
        self.assertAlmostEqual(z, 36)

    def test_infeasible(self):
        status, _, _ = optimize.simplex_max([1], [[1], [-1]], [1, -2])  # x <= 1 and x >= 2
        self.assertEqual(status, "infeasible")

    def test_allocation_respects_area_and_shares(self):
        req = {"total_area_m2": 100000, "profiles": [CROPS["MAIZE"], CROPS["SOYBEAN"], CROPS["TOMATO"]],
               "crops": [{"code": "MAIZE", "price_per_t": 200, "cost_per_ha": 600},
                         {"code": "SOYBEAN", "price_per_t": 450, "cost_per_ha": 400, "min_share_pct": 20},
                         {"code": "TOMATO", "price_per_t": 300, "cost_per_ha": 6000, "max_share_pct": 30}],
               "site": GOOD_MAIZE_SITE}
        out = optimize.optimise_allocation(req)["result"]
        self.assertEqual(out["status"], "optimal")
        total = sum(a["area_ha"] for a in out["allocation"])
        self.assertLessEqual(total, 10.0001)
        by = {a["crop"]: a for a in out["allocation"]}
        self.assertGreaterEqual(by["SOYBEAN"]["area_ha"], 2 - 1e-6)
        self.assertLessEqual(by.get("TOMATO", {"area_ha": 0})["area_ha"], 3 + 1e-6)

    def test_water_constraint_binds(self):
        base = {"total_area_m2": 100000, "profiles": [CROPS["TOMATO"]], "crops": [{"code": "TOMATO", "price_per_t": 300, "cost_per_ha": 1000}], "site": GOOD_MAIZE_SITE}
        free = optimize.optimise_allocation(base)["result"]
        tight = optimize.optimise_allocation(dict(base, water_available_m3=free["water_used_m3"] / 2))["result"]
        self.assertAlmostEqual(tight["water_used_m3"], free["water_used_m3"] / 2, delta=1)


class TestAgronomy(unittest.TestCase):
    def test_taw_from_texture(self):
        out = agronomy.irrigation_advice({"crop": dict(CROPS["MAIZE"]), "growth_stage": "mid", "area_m2": 10000,
                                          "weather": {"et0_mm_day": 5}, "soil": {"texture": "loam", "root_depth_m": 0.6}})["result"]
        self.assertAlmostEqual(out["taw_mm"], 78.0)  # (0.25 - 0.12) x 0.6 m x 1000
        self.assertAlmostEqual(out["etc_mm_day"], 6.0)  # Kc 1.2 x 5
        self.assertEqual(out["suggested_interval_days"], int(out["raw_mm"] / 6.0))

    def test_kc_interpolates_in_development(self):
        kc, stage, _ = agronomy.stage_kc(CROPS["MAIZE"], days_after_planting=25 + 20)  # halfway through development
        self.assertEqual(stage, "development")
        self.assertAlmostEqual(kc, (0.30 + 1.20) / 2, places=3)

    def test_yield_is_prediction_with_interval(self):
        out = agronomy.predict_yield(CROPS["MAIZE"], 10000, 53333, GOOD_MAIZE_SITE)["result"]
        self.assertEqual(out["type"], "predicted")
        lo, hi = out["interval_t_ha"]
        self.assertTrue(lo < out["yield_t_ha"] < hi)
        self.assertAlmostEqual(out["yield_t_ha"], 10 * 1.0 * 1.0 * 0.75, places=2)

    def test_rotation_avoids_conflicts(self):
        crops = [CROPS[c] for c in ("TOMATO", "POTATO", "BEAN", "MAIZE", "CABBAGE")]
        out = agronomy.recommend_rotation({"crops": crops, "seasons": 4, "site": {}})["result"]
        best = out["alternatives"][0]
        self.assertEqual(best["issues"], [])
        seq = best["sequence"]
        fams = [CROPS[c]["family"] for c in seq]
        for i in range(len(seq)):
            self.assertNotEqual(fams[i], fams[(i + 1) % len(seq)])
        self.assertTrue(any(CROPS[c]["n_fixer"] for c in seq))


class TestServer(unittest.TestCase):
    def test_http_roundtrip(self):
        srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            port = srv.server_address[1]
            health = json.loads(urllib.request.urlopen("http://127.0.0.1:%d/health" % port).read())
            self.assertEqual(health["status"], "ok")
            req = urllib.request.Request("http://127.0.0.1:%d/v1/crop-suitability" % port,
                                         data=json.dumps({"site": GOOD_MAIZE_SITE, "crops": list(CROPS.values())}).encode(),
                                         headers={"Content-Type": "application/json"})
            out = json.loads(urllib.request.urlopen(req).read())
            self.assertEqual(out["model_code"], "SUIT_RULE")
            self.assertTrue(out["result"]["ranking"])
            bad = urllib.request.Request("http://127.0.0.1:%d/v1/crop-suitability" % port, data=b"{}")
            with self.assertRaises(urllib.error.HTTPError) as cm:
                urllib.request.urlopen(bad)
            self.assertEqual(cm.exception.code, 400)
        finally:
            srv.shutdown()


if __name__ == "__main__":
    unittest.main()
