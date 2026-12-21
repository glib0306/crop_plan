"""Generate database/seed.sql: permissions, system roles, crop reference data, AI model registry.

Run:  python database/generate_seed.py

Crop values are generic reference defaults (FAO-56 crop coefficients and stage
lengths, ECOCROP-style tolerance ranges). They are starting points only: an
agronomist must review them for the local region before they drive decisions.
The admin user is NOT created here; use `npm run create-admin` in backend/.
"""
import os

MODULES = ["organizations", "users", "farms", "land", "fields", "gis", "layouts", "crops",
           "allocations", "rotation", "intercropping", "greenhouses", "hydroponics", "aquaponics",
           "vertical", "orchards", "soil", "climate", "irrigation", "nutrients", "operations",
           "harvest", "economics", "ai", "reports", "audit", "settings"]
ACTIONS = ["view", "create", "edit", "delete", "approve", "publish", "export", "import"]
SPECIAL = [("users.manage_users", "users", "manage_users"),
           ("ai.manage_ai_models", "ai", "manage_ai_models"),
           ("settings.manage_settings", "settings", "manage_settings")]

ALL = ["%s.%s" % (m, a) for m in MODULES for a in ACTIONS] + [s[0] for s in SPECIAL]
VIEW = ["%s.view" % m for m in MODULES if m not in ("users", "settings", "audit")]


def perms(modules, actions):
    return ["%s.%s" % (m, a) for m in modules for a in actions]


DESIGN = ["farms", "land", "fields", "gis", "layouts", "allocations"]
ROLES = {
    "super_admin": ("Super Administrator", ALL),
    "org_admin": ("Organization Administrator", [p for p in ALL if p != "settings.manage_settings"]),
    "farm_manager": ("Farm Manager", VIEW + perms(DESIGN + ["operations", "harvest", "economics", "rotation"], ["create", "edit", "approve", "export"]) + ["ai.approve", "reports.export"]),
    "agri_engineer": ("Agricultural Engineer", VIEW + perms(DESIGN + ["greenhouses", "hydroponics", "aquaponics", "vertical", "orchards", "irrigation"], ["create", "edit", "export", "import"])),
    "agronomist": ("Agronomist", VIEW + perms(["crops", "allocations", "rotation", "intercropping", "soil", "nutrients", "orchards"], ["create", "edit", "approve"]) + ["ai.create", "ai.approve"]),
    "gis_specialist": ("GIS Specialist", VIEW + perms(["gis", "land", "fields", "farms"], ["create", "edit", "import", "export"])),
    "greenhouse_manager": ("Greenhouse Manager", VIEW + perms(["greenhouses", "hydroponics", "aquaponics", "vertical"], ["create", "edit", "approve"])),
    "irrigation_engineer": ("Irrigation Engineer", VIEW + perms(["irrigation", "nutrients"], ["create", "edit", "approve", "export"])),
    "researcher": ("Researcher", VIEW + perms(["ai", "crops", "climate", "soil"], ["create", "edit", "export", "import"]) + ["ai.manage_ai_models"]),
    "farmer": ("Farmer", VIEW + perms(["operations", "harvest"], ["create", "edit"])),
    "operator": ("Agricultural Operator", ["farms.view", "fields.view", "layouts.view", "operations.view", "operations.edit", "harvest.create"]),
    "auditor": ("Auditor", VIEW + ["audit.view", "reports.export"]),
}

FAMILIES = [  # scientific, common, min seasons between same family
    ("Poaceae", "Grass family", 1), ("Fabaceae", "Legume family", 2),
    ("Solanaceae", "Nightshade family", 3), ("Brassicaceae", "Cabbage family", 3),
    ("Cucurbitaceae", "Gourd family", 2), ("Amaranthaceae", "Amaranth family", 2),
    ("Amaryllidaceae", "Onion family", 3), ("Apiaceae", "Carrot family", 2),
    ("Asteraceae", "Daisy family", 2), ("Rosaceae", "Rose family", 0),
    ("Rutaceae", "Citrus family", 0), ("Anacardiaceae", "Cashew family", 0),
]

# code, common, scientific, family, category, days, perennial, nfixer, color,
#  temp(min,optmin,optmax,max), ph(min,optmin,optmax,max), rain(min,optmin,optmax,max), water, light,
#  N,P2O5,K2O kg/ha, frost_tol, row m, plant m, arrangement, seeds/hill, germ%, 1000-seed g, potential t/ha,
#  stages [(name, days, kc)], root (depth, type), canopy (height, width, type, shade)
CROPS = [
    ("MAIZE", "Maize", "Zea mays", "Poaceae", "cereal", 125, 0, 0, "#E0B03C",
     (10, 18, 33, 47), (4.5, 5.8, 7.8, 8.5), (400, 600, 1200, 1800), "medium", "full_sun",
     180, 80, 80, 0, 0.75, 0.25, "rectangular", 1, 90, 300, 10,
     [("initial", 25, 0.30), ("development", 40, 0.70), ("mid", 40, 1.20), ("late", 20, 0.60)],
     (1.5, "fibrous"), (2.5, 0.6, "tall", "low")),
    ("RICE", "Rice (paddy)", "Oryza sativa", "Poaceae", "cereal", 135, 0, 0, "#9ACD32",
     (10, 20, 30, 36), (4.0, 5.5, 7.0, 8.0), (1000, 1500, 2000, 4000), "high", "full_sun",
     120, 60, 60, 0, 0.20, 0.20, "square", 2, 85, 25, 7,
     [("initial", 30, 1.05), ("development", 30, 1.10), ("mid", 60, 1.20), ("late", 30, 0.90)],
     (0.6, "fibrous"), (1.0, 0.3, "medium", "low")),
    ("WHEAT", "Wheat", "Triticum aestivum", "Poaceae", "cereal", 130, 0, 0, "#D2B48C",
     (5, 15, 23, 32), (5.5, 6.0, 7.5, 8.5), (300, 450, 650, 1000), "medium", "full_sun",
     120, 60, 40, 1, 0.20, 0.03, "rectangular", 1, 90, 40, 6,
     [("initial", 20, 0.40), ("development", 30, 0.75), ("mid", 50, 1.15), ("late", 30, 0.35)],
     (1.2, "fibrous"), (1.0, 0.2, "medium", "low")),
    ("SOYBEAN", "Soybean", "Glycine max", "Fabaceae", "legume", 115, 0, 1, "#8FBC8F",
     (10, 20, 30, 38), (5.0, 6.0, 7.0, 8.0), (450, 600, 1000, 1500), "medium", "full_sun",
     20, 60, 60, 0, 0.45, 0.05, "rectangular", 1, 85, 160, 3.5,
     [("initial", 15, 0.40), ("development", 15, 0.75), ("mid", 40, 1.15), ("late", 15, 0.50)],
     (1.0, "tap"), (0.9, 0.4, "medium", "medium")),
    ("BEAN", "Common bean", "Phaseolus vulgaris", "Fabaceae", "legume", 95, 0, 1, "#6B8E23",
     (10, 16, 25, 32), (5.0, 6.0, 7.0, 7.5), (300, 400, 600, 1200), "medium", "full_sun",
     20, 50, 50, 0, 0.45, 0.10, "rectangular", 2, 85, 350, 2.5,
     [("initial", 20, 0.40), ("development", 30, 0.75), ("mid", 40, 1.15), ("late", 20, 0.35)],
     (0.7, "tap"), (0.5, 0.35, "low", "medium")),
    ("TOMATO", "Tomato", "Solanum lycopersicum", "Solanaceae", "vegetable", 120, 0, 0, "#E5533D",
     (10, 20, 27, 35), (5.0, 6.0, 7.0, 7.5), (400, 600, 1300, 1800), "high", "full_sun",
     150, 100, 200, 0, 1.20, 0.45, "rectangular", 1, 85, 3, 60,
     [("initial", 30, 0.60), ("development", 40, 0.80), ("mid", 40, 1.15), ("late", 25, 0.80)],
     (0.9, "fibrous"), (1.5, 0.6, "climbing", "low")),
    ("POTATO", "Potato", "Solanum tuberosum", "Solanaceae", "root_tuber", 110, 0, 0, "#C2A27A",
     (5, 15, 22, 28), (4.8, 5.0, 6.5, 7.5), (300, 500, 800, 1200), "medium", "full_sun",
     150, 90, 200, 0, 0.75, 0.30, "rectangular", 1, 95, 50000, 35,
     [("initial", 25, 0.50), ("development", 30, 0.75), ("mid", 45, 1.15), ("late", 30, 0.75)],
     (0.5, "fibrous"), (0.6, 0.5, "low", "low")),
    ("CABBAGE", "Cabbage", "Brassica oleracea var. capitata", "Brassicaceae", "vegetable", 100, 0, 0, "#7FB77E",
     (0, 15, 20, 30), (5.5, 6.0, 7.5, 8.0), (300, 400, 700, 1200), "medium", "full_sun",
     150, 80, 150, 1, 0.60, 0.45, "rectangular", 1, 85, 4, 50,
     [("initial", 40, 0.70), ("development", 60, 0.85), ("mid", 50, 1.05), ("late", 15, 0.95)],
     (0.5, "fibrous"), (0.4, 0.5, "low", "medium")),
    ("CUCUMBER", "Cucumber", "Cucumis sativus", "Cucurbitaceae", "vegetable", 90, 0, 0, "#3E8E41",
     (12, 18, 30, 35), (5.5, 6.0, 7.0, 7.5), (400, 500, 1000, 1500), "high", "full_sun",
     100, 60, 120, 0, 1.20, 0.40, "rectangular", 2, 85, 25, 30,
     [("initial", 20, 0.60), ("development", 30, 0.75), ("mid", 40, 1.00), ("late", 15, 0.75)],
     (0.6, "fibrous"), (2.0, 0.6, "climbing", "low")),
    ("LETTUCE", "Lettuce", "Lactuca sativa", "Asteraceae", "vegetable", 70, 0, 0, "#A8D86E",
     (4, 12, 22, 28), (5.5, 6.0, 7.0, 7.5), (300, 350, 600, 1000), "medium", "partial",
     80, 40, 100, 1, 0.30, 0.25, "triangular", 1, 85, 1, 25,
     [("initial", 20, 0.70), ("development", 30, 0.85), ("mid", 15, 1.00), ("late", 10, 0.95)],
     (0.3, "shallow"), (0.25, 0.3, "low", "high")),
    ("ONION", "Onion", "Allium cepa", "Amaryllidaceae", "vegetable", 130, 0, 0, "#B57EDC",
     (4, 12, 25, 30), (5.5, 6.0, 7.0, 8.0), (300, 350, 600, 1000), "medium", "full_sun",
     100, 60, 100, 1, 0.30, 0.10, "rectangular", 1, 80, 4, 35,
     [("initial", 15, 0.70), ("development", 25, 0.85), ("mid", 70, 1.05), ("late", 40, 0.75)],
     (0.4, "shallow"), (0.4, 0.15, "low", "medium")),
    ("CARROT", "Carrot", "Daucus carota", "Apiaceae", "root_tuber", 100, 0, 0, "#F28C28",
     (5, 15, 22, 30), (5.5, 6.0, 7.0, 7.5), (300, 400, 600, 1000), "medium", "full_sun",
     80, 60, 150, 1, 0.30, 0.05, "rectangular", 1, 70, 1.2, 40,
     [("initial", 20, 0.70), ("development", 30, 0.85), ("mid", 30, 1.05), ("late", 20, 0.95)],
     (0.8, "tap"), (0.3, 0.15, "low", "medium")),
    ("APPLE", "Apple", "Malus domestica", "Rosaceae", "fruit", 365, 1, 0, "#C0392B",
     (-25, 15, 24, 35), (5.0, 6.0, 7.0, 7.5), (500, 900, 1300, 2000), "medium", "full_sun",
     80, 30, 100, 1, 4.00, 2.00, "rectangular", 1, 100, 0, 40,
     [("initial", 20, 0.60), ("development", 70, 0.80), ("mid", 120, 1.10), ("late", 60, 0.85)],
     (1.5, "deep"), (4.0, 3.0, "tree", "low")),
    ("ORANGE", "Sweet orange", "Citrus sinensis", "Rutaceae", "fruit", 365, 1, 0, "#F39C12",
     (13, 20, 30, 38), (5.0, 6.0, 7.5, 8.0), (900, 1200, 2000, 3000), "medium", "full_sun",
     150, 60, 150, 0, 6.00, 4.00, "square", 1, 100, 0, 30,
     [("initial", 60, 0.70), ("development", 90, 0.65), ("mid", 120, 0.65), ("late", 95, 0.70)],
     (1.2, "deep"), (5.0, 4.0, "tree", "low")),
    ("MANGO", "Mango", "Mangifera indica", "Anacardiaceae", "fruit", 365, 1, 0, "#F1C40F",
     (10, 24, 30, 42), (4.5, 5.5, 7.5, 8.0), (600, 1000, 1800, 3000), "medium", "full_sun",
     100, 50, 100, 0, 8.00, 8.00, "square", 1, 100, 0, 15,
     [("initial", 60, 0.60), ("development", 90, 0.75), ("mid", 120, 0.85), ("late", 95, 0.70)],
     (2.0, "deep"), (10.0, 8.0, "tree", "low")),
]

# (a, b, score -100..100, relationship, reason). Traditional companion pairings; treat as
# hypotheses to verify locally, not established science.
COMPAT = [
    ("MAIZE", "BEAN", 70, "beneficial", "Legume N-fixation; maize provides climbing support (milpa system)."),
    ("MAIZE", "SOYBEAN", 50, "beneficial", "Strip intercrop widely studied; complementary canopy height and N fixation."),
    ("TOMATO", "LETTUCE", 30, "beneficial", "Lettuce tolerates partial shade under tomato; different root depths."),
    ("CARROT", "ONION", 40, "beneficial", "Commonly paired; differing root architecture."),
    ("CABBAGE", "ONION", 30, "beneficial", "Commonly paired companion crops."),
    ("TOMATO", "POTATO", -80, "antagonistic", "Same family; shared late blight (Phytophthora infestans)."),
    ("BEAN", "ONION", -40, "antagonistic", "Alliums are reported to suppress legume growth."),
    ("CUCUMBER", "POTATO", -30, "antagonistic", "Reported increased blight susceptibility; competition for water."),
]

AI_MODELS = [
    ("SUIT_RULE", "Crop suitability (rule engine)", "crop_suitability", "fuzzy_trapezoid_rules"),
    ("SUIT_RF", "Crop suitability (Random Forest)", "crop_suitability", "random_forest"),
    ("REC_GB", "Crop recommendation", "crop_recommendation", "gradient_boosting"),
    ("YIELD_RULE", "Yield estimate (potential x limiting factors)", "yield_prediction", "liebig_limiting_factor"),
    ("YIELD_RF", "Yield prediction (Random Forest regression)", "yield_prediction", "random_forest_regression"),
    ("ROT_CSP", "Crop rotation (constraint search)", "rotation", "constraint_optimization"),
    ("INTER_RULE", "Intercropping scoring", "intercropping", "rule_based_scoring"),
    ("IRR_WB", "Irrigation (FAO-56 water balance)", "irrigation", "water_balance"),
    ("ALLOC_LP", "Farm allocation optimisation", "allocation", "integer_optimization"),
    ("ANOM_IF", "Anomaly detection", "anomaly", "isolation_forest"),
]


def q(v):
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("\\", "\\\\").replace("'", "''") + "'"


def ins(table, cols, rows):
    return "INSERT INTO `%s` (%s) VALUES\n%s;\n" % (
        table, ", ".join("`%s`" % c for c in cols), ",\n".join("  (" + ", ".join(q(v) for v in r) + ")" for r in rows))


def main():
    o = ["-- CLIS seed data - GENERATED by database/generate_seed.py", "USE `clis_database`;", "SET FOREIGN_KEY_CHECKS = 0;", ""]
    plist = [(p, p.split(".")[0], p.split(".")[1]) for p in ALL]
    o.append(ins("permissions", ["code", "module", "action"], plist))
    o.append(ins("roles", ["organization_id", "code", "name", "is_system"], [(None, c, n, 1) for c, (n, _) in ROLES.items()]))
    for code, (_, ps) in ROLES.items():
        o.append("INSERT INTO role_permissions (role_id, permission_id) SELECT r.id, p.id FROM roles r JOIN permissions p "
                 "ON p.code IN (%s) WHERE r.code = %s AND r.organization_id IS NULL;" % (", ".join(q(x) for x in sorted(set(ps))), q(code)))
    o.append("")
    o.append(ins("organizations", ["code", "name", "country", "default_unit_system", "default_language", "timezone", "is_active"],
                 [("DEMO", "Demonstration Organization", None, "metric", "en", "UTC", 1)]))
    o.append(ins("crop_families", ["scientific_name", "common_name", "min_rotation_gap_seasons"], FAMILIES))
    for c in CROPS:
        (code, common, sci, fam, cat, days, per, nfix, color, temp, ph, rain, water, light, n, p, k, frost,
         rs, ps_, arr, sph, germ, tsw, potential, stages, root, canopy) = c
        o.append("INSERT INTO crops (organization_id, family_id, code, common_name, scientific_name, species, category, "
                 "growth_duration_days, is_perennial, is_nitrogen_fixer, color_hex) SELECT NULL, id, %s, %s, %s, %s, %s, %d, %d, %d, %s "
                 "FROM crop_families WHERE scientific_name = %s;" % (q(code), q(common), q(sci), q(sci), q(cat), days, per, nfix, q(color), q(fam)))
        sub = "(SELECT id FROM crops WHERE code = %s AND organization_id IS NULL)" % q(code)
        o.append("INSERT INTO crop_requirements (crop_id, temp_min_c, temp_opt_min_c, temp_opt_max_c, temp_max_c, ph_min, ph_opt_min, "
                 "ph_opt_max, ph_max, rain_min_mm, rain_opt_min_mm, rain_opt_max_mm, rain_max_mm, water_need, light_need, n_kg_ha, "
                 "p2o5_kg_ha, k2o_kg_ha, frost_tolerant) VALUES (%s, %s);" % (sub, ", ".join(q(v) for v in temp + ph + rain + (water, light, n, p, k, frost))))
        o.append("INSERT INTO crop_spacing_rules (crop_id, system, row_spacing_m, plant_spacing_m, arrangement, seeds_per_hill, germination_pct, "
                 "seed_weight_g_per_1000) VALUES (%s, 'open_field', %s, %s, %s, %d, %s, %s);" % (sub, rs, ps_, q(arr), sph, germ, tsw))
        o.append("INSERT INTO crop_varieties (crop_id, name, maturity_days, potential_yield_t_ha) VALUES (%s, 'Generic reference', %d, %s);"
                 % (sub, days, potential))
        for i, (sn, d, kc) in enumerate(stages, 1):
            o.append("INSERT INTO crop_growth_stages (crop_id, stage_order, stage_name, duration_days, kc) VALUES (%s, %d, %s, %d, %s);"
                     % (sub, i, q(sn), d, kc))
        o.append("INSERT INTO crop_characteristics (crop_id, root_depth_m, root_type, mature_height_m, canopy_width_m, canopy_type, "
                 "shade_tolerance) VALUES (%s, %s, %s, %s, %s, %s, %s);" % (sub, root[0], q(root[1]), canopy[0], canopy[1], q(canopy[2]), q(canopy[3])))
        o.append("")
    for a, b, s, rel, why in COMPAT:
        o.append("INSERT INTO crop_compatibility (crop_a_id, crop_b_id, score, relationship, reason, source) SELECT a.id, b.id, %d, %s, %s, "
                 "'seed reference - verify locally' FROM crops a, crops b WHERE a.code = %s AND b.code = %s AND a.organization_id IS NULL "
                 "AND b.organization_id IS NULL;" % (s, q(rel), q(why), q(a), q(b)))
    o.append("")
    o.append(ins("ai_models", ["code", "name", "task", "algorithm"], AI_MODELS))
    o.append("INSERT INTO ai_model_versions (model_id, version, status, metrics) SELECT id, '1.0.0-rules', 'deployed', "
             "'{\"note\":\"deterministic rule engine, no training data\"}' FROM ai_models WHERE code IN ('SUIT_RULE','YIELD_RULE','ROT_CSP','INTER_RULE','IRR_WB');")
    o.append(ins("soil_types", ["code", "name", "classification_system", "texture_class"], [
        ("SAND", "Sand", "USDA texture", "sand"), ("LOAMY_SAND", "Loamy sand", "USDA texture", "loamy sand"),
        ("SANDY_LOAM", "Sandy loam", "USDA texture", "sandy loam"), ("LOAM", "Loam", "USDA texture", "loam"),
        ("SILT_LOAM", "Silt loam", "USDA texture", "silt loam"), ("CLAY_LOAM", "Clay loam", "USDA texture", "clay loam"),
        ("CLAY", "Clay", "USDA texture", "clay")]))
    # remaining USDA texture classes and common WRB reference soil groups (FR-018 classification)
    o.append(ins("soil_types", ["code", "name", "classification_system", "texture_class"], [
        ("SILT", "Silt", "USDA texture", "silt"), ("SANDY_CLAY_LOAM", "Sandy clay loam", "USDA texture", "sandy clay loam"),
        ("SILTY_CLAY_LOAM", "Silty clay loam", "USDA texture", "silty clay loam"), ("SANDY_CLAY", "Sandy clay", "USDA texture", "sandy clay"),
        ("SILTY_CLAY", "Silty clay", "USDA texture", "silty clay"),
        ("WRB_VR", "Vertisols", "WRB 2022", "clay"), ("WRB_FL", "Fluvisols", "WRB 2022", None), ("WRB_FR", "Ferralsols", "WRB 2022", None),
        ("WRB_LV", "Luvisols", "WRB 2022", None), ("WRB_CM", "Cambisols", "WRB 2022", None), ("WRB_AR", "Arenosols", "WRB 2022", "sand"),
        ("WRB_CH", "Chernozems", "WRB 2022", None), ("WRB_GL", "Gleysols", "WRB 2022", None), ("WRB_AC", "Acrisols", "WRB 2022", None),
        ("WRB_SC", "Solonchaks", "WRB 2022", None)]))
    o.append(ins("fertilizer_products", ["organization_id", "name", "form", "n_pct", "p2o5_pct", "k2o_pct"], [
        (None, "Urea 46-0-0", "granular", 46, 0, 0), (None, "DAP 18-46-0", "granular", 18, 46, 0),
        (None, "MOP 0-0-60", "granular", 0, 0, 60), (None, "NPK 15-15-15", "granular", 15, 15, 15),
        (None, "Calcium nitrate 15.5-0-0", "soluble", 15.5, 0, 0)]))
    o.append("SET FOREIGN_KEY_CHECKS = 1;")
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "seed.sql"), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(o) + "\n")
    # The AI service reads the same crop reference data so both stay in step.
    import json
    crops = []
    for c in CROPS:
        (code, common, sci, fam, cat, days, per, nfix, color, temp, ph, rain, water, light, n, p, k, frost,
         rs, ps_, arr, sph, germ, tsw, potential, stages, root, canopy) = c
        crops.append(dict(code=code, common_name=common, family=fam, category=cat, days=days, perennial=bool(per),
                          n_fixer=bool(nfix), temp=temp, ph=ph, rain=rain, water_need=water, light=light,
                          frost_tolerant=bool(frost), row_spacing_m=rs, plant_spacing_m=ps_,
                          potential_t_ha=potential, stages=[dict(name=s[0], days=s[1], kc=s[2]) for s in stages],
                          root_depth_m=root[0], height_m=canopy[0], canopy=canopy[2], shade_tolerance=canopy[3]))
    fams = {f[0]: f[2] for f in FAMILIES}
    ref = dict(crops=crops, family_gap_seasons=fams,
               compatibility=[dict(a=a, b=b, score=s, relationship=r, reason=w) for a, b, s, r, w in COMPAT])
    with open(os.path.join(here, "..", "ai-service", "clis_ai", "crop_reference.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(ref, f, indent=1)
    print("permissions:", len(ALL), "roles:", len(ROLES), "crops:", len(CROPS))


if __name__ == "__main__":
    main()
