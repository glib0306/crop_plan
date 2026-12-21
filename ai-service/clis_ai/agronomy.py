"""Yield estimate (FR-029), irrigation advice (FR-030) and rotation search (FR-027).

All methods are transparent and documented so agronomists can check them:
  * Yield: potential yield x most-limiting suitability factor x population factor,
    blended with the field's own history when present. A trained regression model
    can replace this once enough local harvest data exists.
  * Irrigation: FAO-56 root-zone water balance (Allen et al., 1998, chapter 8).
  * Rotation: exhaustive/beam search over candidate crops scored with the same
    rules as the backend validator (family gaps, repeats, legumes, diversity).
"""
import itertools
import math

from . import suitability, training

YIELD_MODEL = ("YIELD_RULE", "1.0.0-rules")
IRR_MODEL = ("IRR_WB", "1.0.0-rules")
ROT_MODEL = ("ROT_CSP", "1.0.0-rules")


# ----------------------------------------------------------------- yield
FERTILISER_FACTOR = {"none": 0.6, "low": 0.75, "medium": 0.9, "recommended": 1.0, "high": 1.0}


def _management_factors(management, planting_date, explanation, missing):
    """Fertiliser level and planting-window factors (each <= 1)."""
    f = 1.0
    level = management.get("fertiliser_level")
    if level:
        if level not in FERTILISER_FACTOR:
            raise ValueError("fertiliser_level must be one of %s" % ", ".join(sorted(FERTILISER_FACTOR)))
        f *= FERTILISER_FACTOR[level]
        explanation.append("Fertiliser level '%s' (factor %.2f%s)." % (level, FERTILISER_FACTOR[level], "; no gain above the recommended rate" if level == "high" else ""))
    else:
        missing.append("management.fertiliser_level")
        explanation.append("No fertiliser level given: assumed the recommended rate.")
    windows = management.get("planting_windows") or []
    if planting_date and windows:
        try:
            month = int(str(planting_date)[5:7])
        except ValueError:
            raise ValueError("planting_date must be YYYY-MM-DD")
        def inside(w):
            a, b = int(w[0]), int(w[1])
            return a <= month <= b if a <= b else (month >= a or month <= b)
        if any(inside(w) for w in windows):
            explanation.append("Planting month %d is inside the recorded planting season." % month)
        else:
            f *= 0.85
            explanation.append("Planting month %d is outside the recorded planting season(s): factor 0.85." % month)
    return f


def predict_yield(crop, area_m2, plant_population, site, planting_date=None, management=None, deployed=None):
    management = management or {}
    site = dict(site or {})
    if management.get("irrigated") is not None:
        site["irrigation_available"] = bool(management["irrigated"])
    variety = management.get("variety") or {}
    potential = variety.get("potential_t_ha") or crop.get("potential_t_ha")
    if not potential:
        raise ValueError("crop has no potential yield reference (add a variety with potential_yield_t_ha)")
    ev = suitability.evaluate_crop(crop, site) or {"score": None, "factors": {}, "explanation": [], "confidence": 0.3}
    explanation = ["Potential yield %.2f t/ha (%s)." % (potential, ("variety " + variety["name"]) if variety.get("potential_t_ha") and variety.get("name") else "best recorded variety")]
    if management.get("irrigated") is not None:
        explanation.append("Water supply: %s." % ("irrigated" if management["irrigated"] else "rain-fed"))
    missing = []
    mgmt_factor = _management_factors(management, planting_date, explanation, missing)
    suit = ev["score"] if ev["score"] is not None else 0.75
    if ev["score"] is None:
        explanation.append("No site data: assumed a moderate site factor of 0.75.")
    else:
        lim = ev.get("limiting_factor")
        explanation.append("Site factor %.2f (limiting: %s)." % (suit, lim) if lim else "Site factor %.2f (no limiting factor)." % suit)
    # Population factor: yield-density response is flat near the recommended density
    # and drops when far below it (simple asymptotic response, capped at 1).
    pop_factor = 1.0
    rs, ps = crop.get("row_spacing_m"), crop.get("plant_spacing_m")
    if plant_population and rs and ps:
        rel = plant_population / (area_m2 / (float(rs) * float(ps)))
        pop_factor = min(1.0, 1 - math.exp(-3.0 * rel)) / (1 - math.exp(-3.0))
        pop_factor = max(0.0, min(1.0, pop_factor))
        explanation.append("Population at %.0f%% of recommended density (factor %.2f)." % (rel * 100, pop_factor))
    # Attainable yield in farm conditions is typically ~70-80% of potential (yield gap).
    attainable = 0.75
    est = potential * suit * pop_factor * attainable * mgmt_factor
    explanation.append("Farm attainable fraction 0.75 (typical yield gap).")
    hist = [h["yield_t_ha"] for h in site.get("historical_yields", []) if h.get("crop") == crop["code"]]
    if hist:
        mean_h = sum(hist) / len(hist)
        w = min(0.7, 0.2 * len(hist))
        est = (1 - w) * est + w * mean_h
        explanation.append("Blended with %d historical record(s) on this field (mean %.2f t/ha, weight %.0f%%)." % (len(hist), mean_h, w * 100))
    rel_unc = 0.35 if not hist else max(0.15, 0.35 - 0.05 * len(hist))
    if ev["score"] is None:
        rel_unc += 0.1
    missing = [k for k in ("ph", "temp_mean_c", "rainfall_mm") if site.get(k) is None] + missing
    rule = {
        "model_code": YIELD_MODEL[0], "model_version": YIELD_MODEL[1],
        "result": {
            "type": "predicted", "crop": crop["code"], "yield_t_ha": round(est, 3),
            "interval_t_ha": [round(est * (1 - rel_unc), 3), round(est * (1 + rel_unc), 3)],
            "total_t": round(est * area_m2 / 10000.0, 3), "area_m2": area_m2,
        },
        "confidence": round(max(0.2, 1 - rel_unc), 2),
        "uncertainty": "Approximate 80%% interval ±%d%%. Rule-based estimate; not a measured yield." % round(rel_unc * 100),
        "explanation": explanation,
        "missing_inputs": missing,
    }
    if not deployed:
        return rule
    # A deployed, trained model (FR-031) replaces the rule estimate when it can run; the rule estimate stays alongside.
    values = dict(site)
    values.update({k: v for k, v in management.items() if isinstance(v, (int, float)) and not isinstance(v, bool)})
    if plant_population and area_m2:
        values["plant_density_m2"] = float(plant_population) / float(area_m2)
    try:
        ml, spread, _meta = training.predict_regression(deployed, values, crop["code"])
    except training.ModelUnavailable as e:
        rule["explanation"] = explanation + ["Deployed model %s %s not used: %s. Rule estimate shown." % (deployed.get("code"), deployed.get("version"), e)]
        return rule
    ml = max(0.0, ml)
    half = max(0.1 * ml, 1.2816 * spread) if spread is not None else 0.25 * ml
    rel = half / ml if ml > 0 else 1.0
    return {
        "model_code": deployed["code"], "model_version": deployed["version"],
        "result": {
            "type": "predicted", "crop": crop["code"], "yield_t_ha": round(ml, 3),
            "interval_t_ha": [round(max(0.0, ml - half), 3), round(ml + half, 3)],
            "total_t": round(ml * area_m2 / 10000.0, 3), "area_m2": area_m2,
            "rule_estimate_t_ha": round(est, 3),
        },
        "confidence": round(max(0.2, min(0.95, 1 - rel)), 2),
        "uncertainty": ("Approximate 80%% interval from the spread of the forest's trees (±%d%%)." % round(rel * 100)) if spread is not None
                       else "No spread available from this model: ±25% shown.",
        "explanation": ["Trained model %s version %s (deployed) predicted %.2f t/ha." % (deployed["code"], deployed["version"], ml),
                        "For comparison the rule estimate is %.2f t/ha:" % est] + explanation,
        "missing_inputs": missing,
    }


# ----------------------------------------------------------------- irrigation
TEXTURE_WATER = {  # volumetric field capacity / wilting point (m3/m3), FAO-56 table 19 mid-values
    "sand": (0.12, 0.04), "loamy sand": (0.14, 0.06), "sandy loam": (0.23, 0.10), "loam": (0.25, 0.12),
    "silt loam": (0.29, 0.13), "silt": (0.32, 0.13), "silty clay loam": (0.34, 0.20), "silty clay": (0.36, 0.23),
    "clay loam": (0.32, 0.18), "sandy clay loam": (0.27, 0.17), "sandy clay": (0.30, 0.20), "clay": (0.36, 0.22),
}
EFFICIENCY = {"drip": 0.9, "subsurface": 0.92, "micro_sprinkler": 0.85, "sprinkler": 0.75, "pivot": 0.85, "furrow": 0.6, "flood": 0.5}


def stage_kc(crop, days_after_planting=None, stage=None):
    """Kc for a stage name or day count (FAO-56 linear interpolation in development/late)."""
    stages = crop.get("stages") or []
    if not stages:
        return 1.0, "mid", "crop has no Kc data: assumed Kc = 1.0"
    if stage:
        for s in stages:
            if s["name"] == stage:
                return s["kc"], stage, None
        raise ValueError("unknown growth stage %s" % stage)
    if days_after_planting is None:
        mid = [s for s in stages if s["name"] == "mid"] or stages
        return mid[0]["kc"], mid[0]["name"], "no stage given: used mid-season Kc"
    t = 0
    for i, s in enumerate(stages):
        if days_after_planting < t + s["days"]:
            if s["name"] in ("development", "late") and i > 0:
                prev = stages[i - 1]["kc"]
                nxt = stages[i + 1]["kc"] if (s["name"] == "development" and i + 1 < len(stages)) else s["kc"]
                f = (days_after_planting - t) / float(s["days"])
                kc = prev + f * (nxt - prev) if s["name"] == "development" else stages[i - 1]["kc"] + f * (s["kc"] - stages[i - 1]["kc"])
                return round(kc, 3), s["name"], None
            return s["kc"], s["name"], None
        t += s["days"]
    return stages[-1]["kc"], stages[-1]["name"], "past the last stage: crop should be at harvest"


def irrigation_advice(req):
    crop = req["crop"]
    weather = req.get("weather") or {}
    soil = dict(req.get("soil") or {})
    site = req.get("site") or {}
    notes, missing = [], []
    kc, stage, note = stage_kc(crop, req.get("days_after_planting"), req.get("growth_stage"))
    if note:
        notes.append(note)
    et0 = weather.get("et0_mm_day")
    if et0 is not None and weather.get("et0_source"):
        notes.append("ET0 %.2f mm/day from %s." % (float(et0), weather["et0_source"]))
    if et0 is None:
        missing.append("weather.et0_mm_day")
        et0 = 5.0
        notes.append("No ET0 given: assumed 5 mm/day (typical warm-season value). Enter local ET0 for a real schedule.")
    etc = kc * et0
    texture = soil.get("texture") or site.get("texture")
    fc, wp = soil.get("field_capacity"), soil.get("wilting_point")
    if fc is None or wp is None:
        if texture and texture in TEXTURE_WATER:
            fc, wp = TEXTURE_WATER[texture]
            notes.append("Soil water limits from texture '%s' (FAO-56 table 19)." % texture)
        else:
            fc, wp = TEXTURE_WATER["loam"]
            missing.append("soil.texture")
            notes.append("No soil texture: assumed loam.")
    zr = soil.get("root_depth_m") or crop.get("root_depth_m") or 0.6
    if stage == "initial":
        zr = max(0.15, zr * 0.4)
    taw = 1000 * (fc - wp) * zr  # mm
    p = min(0.8, max(0.1, 0.5 + 0.04 * (5 - etc)))  # FAO-56 p adjustment, base 0.5
    raw = p * taw
    rain_eff = 0.8 * float(weather.get("rain_mm_next_days", 0) or 0)
    method = req.get("method") or "drip"
    eff = EFFICIENCY.get(method, 0.7)
    interval = max(1, int(raw / etc)) if etc > 0 else None
    net = raw
    gross = net / eff
    area = float(req["area_m2"])
    horizon = int(req.get("horizon_days") or 7)
    need_mm = max(0.0, etc * horizon - rain_eff)
    volume = need_mm / eff / 1000.0 * area
    warnings = []
    if req.get("available_water_m3") is not None and volume > float(req["available_water_m3"]):
        warnings.append("Requirement %.1f m3 exceeds available water %.1f m3: consider deficit irrigation or prioritising zones." % (volume, float(req["available_water_m3"])))
    return {
        "model_code": IRR_MODEL[0], "model_version": IRR_MODEL[1],
        "result": {
            "growth_stage": stage, "kc": kc, "et0_mm_day": et0, "etc_mm_day": round(etc, 2),
            "taw_mm": round(taw, 1), "raw_mm": round(raw, 1), "depletion_fraction_p": round(p, 2),
            "suggested_interval_days": interval, "net_depth_per_event_mm": round(net, 1),
            "gross_depth_per_event_mm": round(gross, 1), "horizon_days": horizon,
            "horizon_requirement_mm": round(need_mm, 1), "horizon_volume_m3": round(volume, 2),
            "method": method, "efficiency": eff, "warnings": warnings,
        },
        "confidence": 0.75 if not missing else 0.45,
        "uncertainty": "±20-30% from ET0, soil and Kc estimates. Verify with soil moisture readings before each event.",
        "explanation": notes + ["ETc = Kc x ET0; refill when depletion reaches RAW = p x TAW (FAO-56 ch. 8)."],
        "missing_inputs": missing,
    }


# ----------------------------------------------------------------- rotation
def rotation_score(seq, crops, seasons_per_year=1, site_scores=None):
    """Return (score, findings). seq is a list of crop codes (cyclic rotation)."""
    by = {c["code"]: c for c in crops}
    n = len(seq)
    score = 100.0
    findings = []
    for i in range(n):
        cur = by[seq[i]]
        for back in range(1, n):
            prev = by[seq[(i - back) % n]]
            if back == 1 and prev["code"] == cur["code"]:
                score -= 40
                findings.append("%s follows itself" % cur["common_name"])
            elif prev["family"] == cur["family"] and back - 1 < (cur.get("family_gap_seasons") or 0):
                score -= 30
                findings.append("%s returns too soon after %s (%s)" % (cur["common_name"], prev["common_name"], cur["family"]))
    if not any(by[c].get("n_fixer") for c in seq):
        score -= 10
        findings.append("no legume in the cycle")
    fams = len(set(by[c]["family"] for c in seq))
    score += min(10, (fams - 1) * 4)
    if site_scores:
        score += 10 * (sum(site_scores.get(c, 0.7) for c in seq) / n - 0.7)
    return score, findings


def recommend_rotation(req):
    crops = [c for c in req["crops"] if not c.get("perennial")]
    if not crops:
        raise ValueError("no annual candidate crops")
    previous = req.get("previous") or []
    seasons = int(req["seasons"])
    spy = int(req.get("seasons_per_year") or 1)
    site = req.get("site") or {}
    site_scores = {}
    for c in crops:
        ev = suitability.evaluate_crop(c, site)
        if ev:
            site_scores[c["code"]] = ev["score"]
    pool = [c["code"] for c in crops if site_scores.get(c["code"], 1) >= 0.4]
    all_codes = {c["code"] for c in crops}
    # Include previous crops in scoring as a fixed prefix (non-cyclic history).
    prev_known = [p for p in previous if p in all_codes]
    best = []
    # Exhaustive search is fine for small problems; otherwise beam search.
    if len(pool) ** seasons <= 50000:
        candidates = itertools.product(pool, repeat=seasons)
    else:
        candidates = _beam(pool, seasons, crops, spy, site_scores)
    for seq in candidates:
        seq = list(seq)
        score, findings = rotation_score(seq, crops, spy, site_scores)
        if prev_known:
            # Penalise conflicts between the field's history and the first planned seasons.
            hist_score, hist_findings = rotation_score(prev_known + seq, crops, spy)
            score = score + min(0, hist_score - score) * 0.5
            findings = findings + [f for f in hist_findings if f not in findings]
        best.append((round(score, 1), seq, findings))
    best.sort(key=lambda x: -x[0])
    top = []
    seen = set()
    for s, seq, f in best:
        key = tuple(seq)
        # Skip rotations of the same cycle (A,B,C == B,C,A).
        canon = min(tuple(seq[i:] + seq[:i]) for i in range(len(seq)))
        if canon in seen:
            continue
        seen.add(canon)
        top.append({"sequence": seq, "score": s, "issues": f})
        if len(top) == 5:
            break
    by = {c["code"]: c["common_name"] for c in crops}
    for t in top:
        t["names"] = [by[c] for c in t["sequence"]]
    excluded = sorted(c for c in all_codes if c not in pool)
    return {
        "model_code": ROT_MODEL[0], "model_version": ROT_MODEL[1],
        "result": {"alternatives": top, "previous_crops": previous, "excluded_unsuitable": excluded},
        "confidence": 0.7 if site_scores else 0.55,
        "uncertainty": "Constraint scoring is deterministic; it does not model markets or local pest history beyond the recorded crops.",
        "explanation": ["Search over %d candidate crops x %d seasons." % (len(pool), seasons),
                        "Penalties: same crop consecutively -40, family gap violation -30, no legume -10; bonus for family diversity and site suitability.",
                        "Crops scoring below 0.4 site suitability are excluded."],
        "missing_inputs": [] if site_scores else ["site conditions (soil pH, temperature, rainfall)"],
    }


def _beam(pool, seasons, crops, spy, site_scores, width=200):
    beams = [[c] for c in pool]
    for _ in range(seasons - 1):
        nxt = [b + [c] for b in beams for c in pool]
        nxt.sort(key=lambda s: -rotation_score(s, crops, spy, site_scores)[0])
        beams = nxt[:width]
    return beams
