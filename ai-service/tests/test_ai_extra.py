"""Management inputs, allocation rotation / nitrogen limits and deployed-model safety checks."""
import hashlib
import json
import os
import pickle
import shutil
import tempfile
import unittest

from clis_ai import agronomy, optimize, suitability, training

REF = json.load(open(os.path.join(os.path.dirname(__file__), "..", "clis_ai", "crop_reference.json")))
CROPS = {c["code"]: dict(c, family_gap_seasons=REF["family_gap_seasons"][c["family"]]) for c in REF["crops"]}
SITE = {"ph": 6.5, "temp_mean_c": 25, "rainfall_mm": 800, "frost_risk": False}


def maize(**kw):
    return dict(CROPS["MAIZE"], potential_t_ha=CROPS["MAIZE"].get("potential_t_ha") or 10.0, **kw)


class TestYieldManagement(unittest.TestCase):
    def test_fertiliser_level_scales_estimate(self):
        full = agronomy.predict_yield(maize(), 10000, None, SITE, management={"fertiliser_level": "recommended"})
        low = agronomy.predict_yield(maize(), 10000, None, SITE, management={"fertiliser_level": "low"})
        self.assertAlmostEqual(low["result"]["yield_t_ha"], full["result"]["yield_t_ha"] * 0.75, places=2)
        self.assertNotIn("management.fertiliser_level", full["missing_inputs"])

    def test_variety_potential_and_planting_window(self):
        base = agronomy.predict_yield(maize(), 10000, None, SITE, management={"fertiliser_level": "recommended"})
        var = agronomy.predict_yield(maize(), 10000, None, SITE, management={"fertiliser_level": "recommended", "variety": {"name": "X", "potential_t_ha": 20.0}})
        self.assertGreater(var["result"]["yield_t_ha"], base["result"]["yield_t_ha"])
        inside = agronomy.predict_yield(maize(), 10000, None, SITE, "2026-04-10", {"fertiliser_level": "recommended", "planting_windows": [[3, 5]]})
        outside = agronomy.predict_yield(maize(), 10000, None, SITE, "2026-08-10", {"fertiliser_level": "recommended", "planting_windows": [[3, 5]]})
        self.assertAlmostEqual(outside["result"]["yield_t_ha"], inside["result"]["yield_t_ha"] * 0.85, places=2)
        wrap = agronomy.predict_yield(maize(), 10000, None, SITE, "2026-01-10", {"fertiliser_level": "recommended", "planting_windows": [[11, 2]]})
        self.assertAlmostEqual(wrap["result"]["yield_t_ha"], inside["result"]["yield_t_ha"], places=3)

    def test_bad_fertiliser_level(self):
        with self.assertRaises(ValueError):
            agronomy.predict_yield(maize(), 10000, None, SITE, management={"fertiliser_level": "lots"})

    def test_unusable_deployed_model_falls_back_to_rules(self):
        out = agronomy.predict_yield(maize(), 10000, None, SITE, management={"fertiliser_level": "recommended"},
                                     deployed={"code": "YIELD_RF", "version": "1", "artifact_path": "C:/elsewhere/model.pkl"})
        self.assertEqual(out["model_code"], "YIELD_RULE")
        self.assertTrue(any("not used" in e for e in out["explanation"]))


class TestAllocationLimits(unittest.TestCase):
    def profiles(self):
        return [dict(CROPS[c], potential_t_ha=8.0, n_kg_ha=n) for c, n in (("MAIZE", 150), ("BEAN", 20), ("TOMATO", 200), ("POTATO", 180))]

    def test_previous_crop_excludes_same_crop_and_family(self):
        req = {"total_area_m2": 10000, "profiles": self.profiles(), "site": SITE, "previous_crop": "TOMATO",
               "crops": [{"code": c, "price_per_t": 300, "cost_per_ha": 100} for c in ("MAIZE", "BEAN", "TOMATO", "POTATO")]}
        out = optimize.optimise_allocation(req)
        crops = [a["crop"] for a in out["result"]["allocation"]]
        self.assertNotIn("TOMATO", crops)
        self.assertNotIn("POTATO", crops)  # same family (Solanaceae) as tomato
        self.assertTrue(any("same crop" in e for e in out["explanation"]))
        self.assertTrue(any("same family" in e for e in out["explanation"]))

    def test_nitrogen_budget_is_respected(self):
        req = {"total_area_m2": 20000, "profiles": self.profiles(), "site": SITE, "nitrogen_available_kg": 100,
               "crops": [{"code": "MAIZE", "price_per_t": 300}, {"code": "BEAN", "price_per_t": 100}]}
        out = optimize.optimise_allocation(req)
        self.assertEqual(out["result"]["status"], "optimal")
        self.assertLessEqual(out["result"]["nitrogen_used_kg"], 100.01)

    def test_et0_changes_water_and_is_explained(self):
        base = {"total_area_m2": 10000, "profiles": self.profiles(), "site": SITE, "crops": [{"code": "MAIZE", "price_per_t": 300}]}
        a = optimize.optimise_allocation(dict(base, et0_mm_day=4.0, et0_source="station S"))
        b = optimize.optimise_allocation(dict(base, et0_mm_day=8.0))
        self.assertAlmostEqual(b["result"]["water_used_m3"], 2 * a["result"]["water_used_m3"], delta=0.5)
        self.assertTrue(any("station S" in e for e in a["explanation"]))


class TestDeployedModelSafety(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.saved = training.MODELS_DIR
        training.MODELS_DIR = self.dir
        self.vdir = os.path.join(self.dir, "YIELD_RF", "20260101.000000")
        os.makedirs(self.vdir)
        self.pkl = os.path.join(self.vdir, "model.pkl")
        with open(self.pkl, "wb") as f:
            pickle.dump({"model": None, "features": ["ph"], "target": "y"}, f)
        self.sha = training._sha256(self.pkl)
        self.write_meta(model_sha256=self.sha)

    def tearDown(self):
        training.MODELS_DIR = self.saved
        training._CACHE.clear()
        shutil.rmtree(self.dir)

    def write_meta(self, **kw):
        meta = {"model_code": "YIELD_RF", "version": "20260101.000000"}
        meta.update(kw)
        with open(os.path.join(self.vdir, "metadata.json"), "w") as f:
            json.dump(meta, f)

    def info(self, **kw):
        d = {"code": "YIELD_RF", "version": "20260101.000000", "artifact_path": self.pkl}
        d.update(kw)
        return d

    def assertRefused(self, info, pattern):
        with self.assertRaises(training.ModelUnavailable) as cm:
            training.load_deployed(info)
        self.assertRegex(str(cm.exception), pattern)

    def test_path_outside_models_dir_is_refused(self):
        other = os.path.join(self.dir, "..", "evil.pkl")
        self.assertRefused(self.info(artifact_path=other), "own models folder")
        self.assertRefused(self.info(code="OTHER"), "own models folder")

    def test_tampered_file_is_refused(self):
        with open(self.pkl, "ab") as f:
            f.write(b"x")
        self.assertRefused(self.info(), "checksum mismatch")

    def test_backend_checksum_must_match_too(self):
        self.assertRefused(self.info(sha256="0" * 64), "checksum mismatch")

    def test_missing_checksum_and_metadata_mismatch_are_refused(self):
        self.write_meta()
        self.assertRefused(self.info(), "no stored checksum")
        self.write_meta(model_sha256=self.sha, version="other")
        self.assertRefused(self.info(), "metadata does not match")

    def test_verified_artefact_loads_when_sklearn_present(self):
        if not training.sklearn_available():
            self.assertRefused(self.info(sha256=self.sha), "scikit-learn")
        else:
            bundle, meta = training.load_deployed(self.info(sha256=self.sha))
            self.assertEqual(bundle["features"], ["ph"])

    def test_feature_vector_reports_missing_inputs(self):
        vec, missing = training.feature_vector(["ph", "rain", "crop=MAIZE", "crop=BEAN"], {"ph": 6.5}, "MAIZE")
        self.assertEqual(vec, [6.5, 0.0, 1.0, 0.0])
        self.assertEqual(missing, ["rain"])
        _, missing2 = training.feature_vector(["ph", "crop=MAIZE"], {"ph": 6}, "TOMATO")
        self.assertTrue(any("not in the training data" in m for m in missing2))


class TestSuitabilityWithModel(unittest.TestCase):
    def test_without_model_is_plain_rules(self):
        out = suitability.recommend_with_model(SITE, [CROPS["MAIZE"]], None)
        self.assertNotIn("deployed_model", out["result"])

    def test_unusable_model_is_explained(self):
        out = suitability.recommend_with_model(SITE, [CROPS["MAIZE"]], {"code": "SUIT_RF", "version": "1", "artifact_path": "/nowhere/model.pkl"})
        self.assertNotIn("deployed_model", out["result"])
        self.assertTrue(any("not used" in e for e in out["explanation"]))


if __name__ == "__main__":
    unittest.main()
