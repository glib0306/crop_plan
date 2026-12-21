"""FR-026 crop allocation optimisation: linear programme solved with a small
dense simplex (two-phase, Bland's rule). No third-party solver is needed, so it
runs on a plain offline Python 3.7 install.

    maximise   sum_i  value_i * a_i            (a_i = hectares of crop i)
    subject to sum_i  a_i                <= total_ha
               sum_i  water_i * a_i      <= water_m3        (optional)
               sum_i  n_i * a_i          <= nitrogen_kg     (optional fertiliser N budget)
               min_i <= a_i <= max_i                         (share limits)
Crops that break the rotation after the field's previous crop (same crop, or same family
within the family's minimum gap) are excluded before optimising.
"""

EPS = 1e-9
MODEL = ("ALLOC_LP", "1.0.0-simplex")


def simplex_max(c, A, b):
    """Maximise c.x s.t. A x <= b, x >= 0 (b may be negative -> phase 1).
    Returns (status, x, objective). status: 'optimal' | 'infeasible' | 'unbounded'."""
    m, n = len(A), len(c)
    # Tableau with slack variables; artificial variables for rows with b < 0.
    rows = []
    art_rows = []
    for i in range(m):
        row = list(A[i]) + [0.0] * m
        row[n + i] = 1.0
        rhs = b[i]
        if rhs < 0:
            row = [-v for v in row]
            rhs = -rhs
            art_rows.append(i)
        rows.append(row + [rhs])
    n_art = len(art_rows)
    for k, i in enumerate(art_rows):
        for j, r in enumerate(rows):
            r.insert(n + m + k, 1.0 if j == i else 0.0)
    width = n + m + n_art
    basis = []
    for i in range(m):
        basis.append(n + m + art_rows.index(i) if i in art_rows else n + i)

    def pivot(r, col):
        pv = rows[r][col]
        rows[r] = [v / pv for v in rows[r]]
        for i in range(m):
            if i != r and abs(rows[i][col]) > EPS:
                f = rows[i][col]
                rows[i] = [a - f * bb for a, bb in zip(rows[i], rows[r])]
        basis[r] = col

    def run(obj, allowed):
        for _ in range(5000):
            # reduced costs
            red = []
            for j in range(width):
                if j not in allowed:
                    red.append(0.0)
                    continue
                z = sum(obj[basis[i]] * rows[i][j] for i in range(m))
                red.append(obj[j] - z)
            enter = next((j for j in range(width) if j in allowed and red[j] > EPS), None)  # Bland
            if enter is None:
                return "optimal"
            ratios = [(rows[i][-1] / rows[i][enter], basis[i], i) for i in range(m) if rows[i][enter] > EPS]
            if not ratios:
                return "unbounded"
            _, _, leave = min(ratios)
            pivot(leave, enter)
        return "iteration_limit"

    if n_art:
        obj1 = [0.0] * (n + m) + [-1.0] * n_art
        run(obj1, set(range(width)))
        if sum(rows[i][-1] for i in range(m) if basis[i] >= n + m) > 1e-7:
            return "infeasible", None, None
        # drive remaining artificials out of the basis if possible
        for i in range(m):
            if basis[i] >= n + m:
                col = next((j for j in range(n + m) if abs(rows[i][j]) > EPS), None)
                if col is not None:
                    pivot(i, col)
    obj2 = list(c) + [0.0] * (m + n_art)
    status = run(obj2, set(range(n + m)))
    if status != "optimal":
        return status, None, None
    x = [0.0] * n
    for i in range(m):
        if basis[i] < n:
            x[basis[i]] = rows[i][-1]
    return "optimal", x, sum(ci * xi for ci, xi in zip(c, x))


def optimise_allocation(req):
    profiles = {p["code"]: p for p in req.get("profiles", [])}
    crops = req["crops"]
    total_ha = float(req["total_area_m2"]) / 10000.0
    objective = req.get("objective") or "gross_margin"
    site = req.get("site") or {}
    from .suitability import evaluate_crop
    names, value, water, nitro, lo, hi, notes = [], [], [], [], [], [], []
    et0 = float(req.get("et0_mm_day") or 5.0)
    et0_note = "ET0 %.1f mm/day%s" % (et0, (" from " + req["et0_source"]) if req.get("et0_source") else (" (given)" if req.get("et0_mm_day") else " (assumed)"))
    prev_codes = [c for c in ([req.get("previous_crop")] if req.get("previous_crop") else []) + list(req.get("previous_crops") or []) if c]
    prev = profiles.get(prev_codes[0]) if prev_codes else None
    if prev_codes and not prev:
        notes.append("previous crop %s has no profile: rotation not checked" % prev_codes[0])
    elif prev and prev.get("n_fixer"):
        notes.append("previous crop %s is a legume: following crops may need less nitrogen (not credited automatically)" % prev["common_name"])
    n_budget = req.get("nitrogen_available_kg")
    for c in crops:
        code = c["code"]
        p = profiles.get(code)
        if not p:
            notes.append("%s skipped: no crop profile" % code)
            continue
        if prev and not p.get("perennial"):
            if prev["code"] == code:
                notes.append("%s excluded: same crop as the previous season (rotation)" % code)
                continue
            gap = int(p.get("family_gap_seasons") or 0)
            if prev.get("family") == p.get("family") and gap > 0:
                notes.append("%s excluded: same family (%s) as the previous crop %s; the family needs a %d-season gap" % (code, p.get("family"), prev["code"], gap))
                continue
        ev = evaluate_crop(p, site)
        suit = ev["score"] if ev else 0.75
        if suit < 0.4:
            notes.append("%s excluded: site suitability %.2f (class N)" % (code, suit))
            continue
        yld = (p.get("potential_t_ha") or 0) * suit * 0.75
        price = float(c.get("price_per_t") or 0)
        cost = float(c.get("cost_per_ha") or 0)
        v = yld * price - cost if objective == "gross_margin" else yld
        # Seasonal crop water need: sum(Kc x days) x assumed ET0 of 5 mm/day -> m3/ha.
        kc_days = sum(s["kc"] * s["days"] for s in p.get("stages", [])) or (p.get("days") or 100)
        names.append(code)
        value.append(v)
        water.append(kc_days * et0 * 10.0)
        if n_budget is not None and p.get("n_kg_ha") is None:
            notes.append("%s has no nitrogen requirement recorded: counted as 0 kg N/ha" % code)
        nitro.append(float(p.get("n_kg_ha") or 0))
        lo.append(total_ha * float(c.get("min_share_pct") or 0) / 100.0)
        hi.append(total_ha * float(c.get("max_share_pct") or 100) / 100.0)
    if not names:
        raise ValueError("no feasible crops after suitability screening")
    n = len(names)
    # Substitute a_i = lo_i + y_i  ->  y_i <= hi_i - lo_i
    A, b = [], []
    A.append([1.0] * n); b.append(total_ha - sum(lo))
    if req.get("water_available_m3") is not None:
        A.append(list(water)); b.append(float(req["water_available_m3"]) - sum(w * l for w, l in zip(water, lo)))
    if n_budget is not None:
        A.append(list(nitro)); b.append(float(n_budget) - sum(nn * l for nn, l in zip(nitro, lo)))
    for i in range(n):
        row = [0.0] * n; row[i] = 1.0
        A.append(row); b.append(hi[i] - lo[i])
    if any(bi < -1e-9 for bi in b[:len(A) - n]):
        return _infeasible(notes, "minimum shares already exceed the available area, water or nitrogen")
    status, y, _ = simplex_max(value, A, b)
    if status != "optimal":
        return _infeasible(notes, "optimisation " + status)
    alloc = []
    for i in range(n):
        ha = lo[i] + y[i]
        if ha > 1e-6:
            alloc.append({"crop": names[i], "area_ha": round(ha, 4), "area_m2": round(ha * 10000, 1),
                          "share_pct": round(100 * ha / total_ha, 1), "objective_per_ha": round(value[i], 2),
                          "water_m3": round(water[i] * ha, 1), "nitrogen_kg": round(nitro[i] * ha, 1)})
    alloc.sort(key=lambda a: -a["area_ha"])
    total_obj = sum(a["objective_per_ha"] * a["area_ha"] for a in alloc)
    used = sum(a["area_ha"] for a in alloc)
    if used < total_ha - 1e-6:
        notes.append("%.2f ha left unallocated: every remaining crop has a negative %s or water is binding." % (total_ha - used, objective))
    return {
        "model_code": MODEL[0], "model_version": MODEL[1],
        "result": {"status": "optimal", "objective": objective, "objective_value": round(total_obj, 2),
                   "allocation": alloc, "total_area_ha": round(total_ha, 4), "water_used_m3": round(sum(a["water_m3"] for a in alloc), 1),
                   "nitrogen_used_kg": round(sum(a["nitrogen_kg"] for a in alloc), 1), "previous_crop": prev_codes[0] if prev_codes else None},
        "confidence": 0.6,
        "uncertainty": "Exact optimum of a linear model; real outcomes depend on the yield, price and water estimates used (each roughly ±25%).",
        "explanation": notes + ["Linear programme maximising %s under area, water%s and share constraints." % (objective.replace("_", " "), ", nitrogen" if n_budget is not None else ""),
                                "Yield per ha = potential x site suitability x 0.75 attainable fraction; water = sum(Kc x stage days) x %s." % et0_note],
        "missing_inputs": [] if site else ["site conditions"],
    }


def _infeasible(notes, why):
    return {"model_code": MODEL[0], "model_version": MODEL[1], "result": {"status": "infeasible", "reason": why},
            "confidence": 1.0, "uncertainty": None, "explanation": notes + [why], "missing_inputs": []}
