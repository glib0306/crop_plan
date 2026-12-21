"""FR-025 crop suitability: fuzzy trapezoidal rule engine.

For each factor the crop's tolerance range [min, opt_min, opt_max, max] defines a
trapezoid: 1.0 inside the optimum, falling linearly to 0 at the absolute limits.
Overall suitability follows Liebig's law of the minimum (the most limiting factor
decides), which mirrors the FAO land-evaluation approach:
    S1 >= 0.80   highly suitable
    S2 >= 0.60   moderately suitable
    S3 >= 0.40   marginally suitable
    N  <  0.40   not suitable
Missing inputs are reported and lower the confidence instead of being guessed.
"""

MODEL_CODE = "SUIT_RULE"
MODEL_VERSION = "1.0.0-rules"

FACTORS = [
    # name, site key, crop key, unit
    ("soil_ph", "ph", "ph", "pH"),
    ("temperature", "temp_mean_c", "temp", "°C"),
    ("rainfall", "rainfall_mm", "rain", "mm/year"),
]


def trapezoid(x, t):
    lo, olo, ohi, hi = t
    if None in (lo, olo, ohi, hi):
        return None
    if olo <= x <= ohi:
        return 1.0
    if x <= lo or x >= hi:
        return 0.0
    if x < olo:
        return (x - lo) / float(olo - lo) if olo > lo else 1.0
    return (hi - x) / float(hi - ohi) if hi > ohi else 1.0


def suitability_class(score):
    if score >= 0.8:
        return "S1"
    if score >= 0.6:
        return "S2"
    if score >= 0.4:
        return "S3"
    return "N"


def evaluate_crop(crop, site):
    factors = {}
    explanations = []
    missing = []
    for name, skey, ckey, unit in FACTORS:
        x = site.get(skey)
        rng = crop.get(ckey)
        if x is None:
            missing.append(skey)
            continue
        s = trapezoid(float(x), rng) if rng else None
        if s is None:
            continue
        factors[name] = round(s, 3)
        if s < 1.0:
            lo, olo, ohi, hi = rng
            side = "below" if float(x) < olo else "above"
            explanations.append("%s %s %s is %s the optimum %s-%s (score %.2f)" % (name, x, unit, side, olo, ohi, s))

    # Water supply: rainfall shortfall can be offset by irrigation.
    if "rainfall" in factors and factors["rainfall"] < 1.0 and site.get("irrigation_available"):
        rain = float(site.get("rainfall_mm"))
        if rain < crop["rain"][1]:
            factors["rainfall"] = max(factors["rainfall"], 0.85)
            explanations.append("rainfall shortfall offset by available irrigation")

    # Frost: hard limit for frost-sensitive crops.
    if site.get("frost_risk") is True and not crop.get("frost_tolerant") and not crop.get("perennial"):
        factors["frost"] = 0.5
        explanations.append("frost risk: plant only in the frost-free window")
    elif site.get("frost_risk") is None:
        missing.append("frost_risk")

    # Absolute minimum temperature for perennials (winter survival).
    if crop.get("perennial") and site.get("temp_min_c") is not None and crop["temp"][0] is not None:
        if float(site["temp_min_c"]) < crop["temp"][0]:
            factors["winter_survival"] = 0.0
            explanations.append("minimum temperature %s °C is below the survival limit %s °C" % (site["temp_min_c"], crop["temp"][0]))

    # Salinity (EC of saturated extract); most crops start losing yield above 2-4 dS/m.
    if site.get("ec_ds_m") is not None:
        ec = float(site["ec_ds_m"])
        s = 1.0 if ec <= 2 else max(0.0, 1.0 - (ec - 2) * 0.12)
        factors["salinity"] = round(s, 3)
        if s < 1:
            explanations.append("soil EC %.1f dS/m: expect salt stress" % ec)

    if not factors:
        return None
    limiting = min(factors, key=factors.get)
    score = factors[limiting]
    total_inputs = len(FACTORS) + 1
    available = total_inputs - len([m for m in missing if m in ("ph", "temp_mean_c", "rainfall_mm", "frost_risk")])
    confidence = round(0.9 * available / float(total_inputs), 2)
    return {
        "crop": crop["code"],
        "crop_name": crop.get("common_name", crop["code"]),
        "score": round(score, 3),
        "class": suitability_class(score),
        # no factor limits the crop when every one is at its optimum (score 1)
        "limiting_factor": limiting if score < 1 else None,
        "factors": factors,
        "explanation": explanations or ["all assessed factors within the optimum range"],
        "confidence": confidence,
    }


def recommend(site, crops):
    results = [r for r in (evaluate_crop(c, site) for c in crops) if r]
    results.sort(key=lambda r: (-r["score"], r["crop"]))
    missing = sorted(set(k for k, _, _, _ in [(f[1], 0, 0, 0) for f in FACTORS] if site.get(k) is None)
                     | ({"frost_risk"} if site.get("frost_risk") is None else set()))
    confidence = round(sum(r["confidence"] for r in results) / len(results), 2) if results else 0.0
    return {
        "model_code": MODEL_CODE,
        "model_version": MODEL_VERSION,
        "result": {"ranking": results, "site": site},
        "confidence": confidence,
        "uncertainty": "Rule-based ranges are generic reference values; scores have roughly ±0.1 uncertainty. "
                       + ("Missing inputs: %s." % ", ".join(missing) if missing else "All core inputs present."),
        "explanation": ["Overall score = most limiting factor (Liebig's law of the minimum).",
                        "Classes: S1 >= 0.8, S2 >= 0.6, S3 >= 0.4, N < 0.4 (FAO land evaluation)."],
        "missing_inputs": missing,
    }


def recommend_with_model(site, crops, deployed=None):
    """Rule ranking, plus the probabilities of a deployed trained classifier alongside it (FR-031).

    The rule classes stay the primary, explainable result; a model probability is added to each crop
    the model can score, labelled with the model version. If the model cannot run, the reason is given.
    """
    out = recommend(site, crops)
    if not deployed:
        return out
    from . import training
    scored, reason = 0, None
    for r in out["result"]["ranking"]:
        try:
            p, _meta = training.predict_probability(deployed, site, r["crop"])
            r["model_probability"] = round(p, 3)
            scored += 1
        except training.ModelUnavailable as e:
            reason = str(e)
            if "checksum" in reason or "folder" in reason or "metadata" in reason or "missing for" in reason or "scikit" in reason:
                break  # a problem with the artefact itself: stop trying
    label = "%s %s" % (deployed.get("code"), deployed.get("version"))
    if scored:
        out["result"]["deployed_model"] = {"code": deployed.get("code"), "version": deployed.get("version"), "crops_scored": scored}
        out["explanation"].append("Deployed model %s added a probability of suitability for %d crop(s); the class still comes from the rules." % (label, scored))
    else:
        out["explanation"].append("Deployed model %s not used: %s." % (label, reason or "no crop could be scored"))
    return out
