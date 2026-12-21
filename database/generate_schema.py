"""Generate database/schema.sql for CLIS (MySQL 5.6.3 target build).

Run:  python database/generate_schema.py

Why a generator: 93+ tables must follow identical conventions, and the
MySQL 5.6.3 baseline has restrictions that are easy to break by hand:

* 5.6.3 allows only ONE TIMESTAMP column per table with DEFAULT/ON UPDATE
  CURRENT_TIMESTAMP (relaxed in 5.6.5), and DATETIME cannot default to
  CURRENT_TIMESTAMP. So every table gets `created_at TIMESTAMP DEFAULT
  CURRENT_TIMESTAMP` and `updated_at DATETIME NULL`, which the API sets.
* No fractional seconds (5.6.4+), no native JSON, no InnoDB FULLTEXT (5.6.4+),
  no InnoDB spatial indexes. GeoJSON is stored as validated LONGTEXT.
* InnoDB index prefix limit is 767 bytes, so indexed utf8mb4 VARCHARs are
  capped at 191 characters.

Column shorthand
  str / str:N      VARCHAR(191) / VARCHAR(N)
  text, ltext      TEXT, LONGTEXT
  dec / dec:P,S    DECIMAL(14,4) / DECIMAL(P,S)   (scientific measurements)
  lat, lng         DECIMAL(10,7)
  int, bool, date, dt
  enum:a|b|c       ENUM('a','b','c')
  fk:table         BIGINT UNSIGNED + FOREIGN KEY ... ON DELETE RESTRICT
  fk:table:cascade / fk:table:null   ... ON DELETE CASCADE / SET NULL
A leading '!' means NOT NULL.  'uniq:a,b' entries add a UNIQUE key.
"""
import os

ORG = "!fk:organizations"  # organisational access restriction column

T = []  # (name, comment, [(col, spec)], [extra keys])


def t(name, comment, cols, keys=None):
    T.append((name, comment, cols, keys or []))


# --------------------------------------------------------------- security
t("organizations", "Tenant organisations", [
    ("code", "!str:64"), ("name", "!str"), ("legal_name", "str"),
    ("country", "str:64"), ("address", "text"), ("phone", "str:64"),
    ("email", "str"), ("default_unit_system", "!enum:metric|imperial"),
    ("default_language", "!str:16"), ("timezone", "str:64"), ("is_active", "!bool"),
], ["uniq:code"])
t("organization_branches", "Branches of an organisation", [
    ("organization_id", "!fk:organizations:cascade"), ("code", "!str:64"),
    ("name", "!str"), ("address", "text"), ("is_active", "!bool"),
], ["uniq:organization_id,code"])
t("users", "Local user accounts (bcrypt password hashes)", [
    ("organization_id", "fk:organizations"), ("branch_id", "fk:organization_branches:null"),
    ("username", "!str:64"), ("email", "str"), ("full_name", "!str"),
    ("password_hash", "!str:100"), ("user_category", "!str:64"),
    ("is_active", "!bool"), ("is_super_admin", "!bool"),
    ("failed_login_count", "!int"), ("locked_until", "dt"),
    ("last_login_at", "dt"), ("password_changed_at", "dt"),
    ("preferred_language", "str:16"), ("preferred_units", "enum:metric|imperial"),
], ["uniq:username"])
t("roles", "Configurable roles (organization_id NULL = system role)", [
    ("organization_id", "fk:organizations:cascade"), ("code", "!str:64"),
    ("name", "!str"), ("description", "text"), ("is_system", "!bool"),
], ["uniq:organization_id,code"])
t("permissions", "Permission catalogue, e.g. farms.create", [
    ("code", "!str:128"), ("module", "!str:64"),
    ("action", "!enum:view|create|edit|delete|approve|publish|export|import|manage_users|manage_ai_models|manage_settings"),
    ("description", "str"),
], ["uniq:code"])
t("role_permissions", "Role to permission grants", [
    ("role_id", "!fk:roles:cascade"), ("permission_id", "!fk:permissions:cascade"),
], ["uniq:role_id,permission_id"])
t("user_roles", "User to role assignments", [
    ("user_id", "!fk:users:cascade"), ("role_id", "!fk:roles:cascade"),
], ["uniq:user_id,role_id"])
t("audit_logs", "User activity, data modification, import/export and admin history", [
    ("organization_id", "fk:organizations:null"), ("user_id", "fk:users:null"),
    ("action", "!str:64"), ("entity_type", "!str:64"), ("entity_id", "str:64"),
    ("http_method", "str:10"), ("path", "str"), ("ip_address", "str:45"),
    ("before_data", "ltext"), ("after_data", "ltext"), ("outcome", "!enum:success|failure"),
], ["idx:entity_type,entity_id", "idx:created_at"])
# Additional (not in SRS 6.2): server-side sessions for session management.
t("user_sessions", "ADDITIONAL: server-side sessions (token stored as SHA-256 hash)", [
    ("user_id", "!fk:users:cascade"), ("token_hash", "!str:64"), ("csrf_token", "!str:64"),
    ("ip_address", "str:45"), ("user_agent", "str"), ("expires_at", "!dt"),
    ("revoked_at", "dt"),
], ["uniq:token_hash"])

# --------------------------------------------------------------- farm & GIS
t("farms", "Registered farms", [
    ("organization_id", ORG), ("branch_id", "fk:organization_branches:null"),
    ("code", "!str:64"), ("name", "!str"),
    ("farm_type", "!enum:open_field|vegetable|greenhouse|polyhouse|hydroponic|aquaponic|vertical|rooftop|orchard|cereal|agroforestry|mixed|research"),
    ("owner_name", "str"), ("ownership_type", "str:64"), ("address", "text"),
    ("latitude", "lat"), ("longitude", "lng"), ("elevation_m", "dec:8,2"),
    ("total_area_m2", "dec:16,2"), ("status", "!enum:active|inactive|archived"),
    ("description", "text"), ("photo_paths", "text"),
], ["uniq:organization_id,code"])
t("land_parcels", "Land parcels within a farm", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("parcel_number", "!str:64"),
    ("land_use", "str:64"), ("ownership", "str"), ("area_m2", "dec:16,2"),
    ("mean_elevation_m", "dec:8,2"), ("mean_slope_pct", "dec:6,2"), ("aspect_deg", "dec:6,2"),
    ("suitability_class", "str:32"), ("boundary_geojson", "ltext"),
], ["uniq:farm_id,parcel_number"])
t("fields", "Agricultural fields", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"),
    ("parcel_id", "fk:land_parcels:null"), ("parent_field_id", "fk:fields:null"),
    ("code", "!str:64"), ("name", "!str"), ("field_type", "str:64"),
    ("area_m2", "dec:16,2"), ("usable_area_m2", "dec:16,2"),
    ("status", "!enum:planned|fallow|prepared|planted|harvested|inactive"),
    ("boundary_geojson", "ltext"),
], ["uniq:farm_id,code"])
t("plots", "Plots (subdivisions of fields)", [
    ("organization_id", ORG), ("field_id", "!fk:fields:cascade"), ("code", "!str:64"),
    ("name", "str"), ("area_m2", "dec:16,2"), ("status", "!str:32"),
    ("boundary_geojson", "ltext"),
], ["uniq:field_id,code"])
t("farm_boundaries", "Versioned farm boundary geometries", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("version_no", "!int"),
    ("crs", "!str:32"), ("geojson", "!ltext"), ("area_m2", "dec:16,2"),
    ("perimeter_m", "dec:14,2"), ("is_current", "!bool"), ("source", "str:64"),
], ["uniq:farm_id,version_no"])
t("gis_layers", "Map layers (vector or local raster)", [
    ("organization_id", ORG), ("farm_id", "fk:farms:cascade"), ("name", "!str"),
    ("layer_type", "!enum:vector|raster|tiles"), ("crs", "!str:32"),
    ("local_path", "str:500"), ("style", "text"), ("z_order", "!int"),
    ("is_visible", "!bool"),
])
t("gis_features", "GeoJSON features belonging to a layer", [
    ("organization_id", ORG), ("layer_id", "!fk:gis_layers:cascade"),
    ("feature_type", "!enum:Point|LineString|Polygon|MultiPolygon|MultiLineString|MultiPoint"),
    ("name", "str"), ("properties", "ltext"), ("geojson", "!ltext"),
    ("min_lat", "lat"), ("min_lng", "lng"), ("max_lat", "lat"), ("max_lng", "lng"),
    ("area_m2", "dec:16,2"), ("length_m", "dec:14,2"),
], ["idx:min_lat,min_lng"])
t("terrain_surfaces", "Elevation surfaces (DEM files stored locally)", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("name", "!str"),
    ("local_path", "!str:500"), ("resolution_m", "dec:8,3"), ("crs", "!str:32"),
    ("min_elevation_m", "dec:8,2"), ("max_elevation_m", "dec:8,2"),
])
t("farm_structures", "Buildings, sheds, tanks and other structures", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("name", "!str"),
    ("structure_type", "!str:64"), ("length_m", "dec:10,2"), ("width_m", "dec:10,2"),
    ("height_m", "dec:10,2"), ("rotation_deg", "dec:6,2"), ("geojson", "ltext"),
])
t("farm_roads", "Roads and access paths", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("name", "str"),
    ("road_type", "!str:64"), ("width_m", "dec:8,2"), ("length_m", "dec:12,2"),
    ("geojson", "!ltext"),
])

# --------------------------------------------------------------- crop master
t("crop_families", "Botanical families (rotation grouping)", [
    ("scientific_name", "!str"), ("common_name", "str"),
    ("min_rotation_gap_seasons", "!int"), ("notes", "text"),
], ["uniq:scientific_name"])
t("crops", "Crop master records", [
    ("organization_id", "fk:organizations:cascade"), ("family_id", "!fk:crop_families"),
    ("code", "!str:64"), ("common_name", "!str"), ("scientific_name", "!str"),
    ("species", "str"),
    ("category", "!enum:cereal|legume|vegetable|fruit|tree|root_tuber|oilseed|fibre|forage|herb|flower|other"),
    ("growth_duration_days", "int"), ("is_perennial", "!bool"), ("is_nitrogen_fixer", "!bool"),
    ("color_hex", "str:7"), ("description", "text"),
], ["uniq:organization_id,code"])
t("crop_varieties", "Varieties / cultivars", [
    ("crop_id", "!fk:crops:cascade"), ("name", "!str"), ("maturity_days", "int"),
    ("potential_yield_t_ha", "dec:10,3"), ("rootstock", "str"), ("pollination_group", "str:64"),
    ("notes", "text"),
], ["uniq:crop_id,name"])
t("crop_characteristics", "Root/canopy/habit characteristics", [
    ("crop_id", "!fk:crops:cascade"), ("root_depth_m", "dec:6,2"),
    ("root_type", "enum:shallow|medium|deep|tap|fibrous"), ("mature_height_m", "dec:6,2"),
    ("canopy_width_m", "dec:6,2"), ("canopy_type", "enum:low|medium|tall|climbing|tree"),
    ("shade_tolerance", "enum:low|medium|high"), ("growth_habit", "str:64"),
], ["uniq:crop_id"])
t("crop_growth_stages", "Growth stages with FAO-56 crop coefficients", [
    ("crop_id", "!fk:crops:cascade"), ("stage_order", "!int"),
    ("stage_name", "!enum:initial|development|mid|late|other"),
    ("duration_days", "!int"), ("kc", "dec:5,3"),
], ["uniq:crop_id,stage_order"])
t("crop_requirements", "Environmental requirements (optimal and absolute ranges)", [
    ("crop_id", "!fk:crops:cascade"),
    ("temp_min_c", "dec:5,2"), ("temp_opt_min_c", "dec:5,2"), ("temp_opt_max_c", "dec:5,2"), ("temp_max_c", "dec:5,2"),
    ("ph_min", "dec:4,2"), ("ph_opt_min", "dec:4,2"), ("ph_opt_max", "dec:4,2"), ("ph_max", "dec:4,2"),
    ("rain_min_mm", "dec:8,2"), ("rain_opt_min_mm", "dec:8,2"), ("rain_opt_max_mm", "dec:8,2"), ("rain_max_mm", "dec:8,2"),
    ("water_need", "enum:low|medium|high"), ("light_need", "enum:full_sun|partial|shade"),
    ("soil_textures", "str"), ("n_kg_ha", "dec:8,2"), ("p2o5_kg_ha", "dec:8,2"), ("k2o_kg_ha", "dec:8,2"),
    ("frost_tolerant", "!bool"),
], ["uniq:crop_id"])
t("crop_spacing_rules", "Recommended spacing by planting system", [
    ("crop_id", "!fk:crops:cascade"), ("system", "!str:64"),
    ("row_spacing_m", "!dec:8,3"), ("plant_spacing_m", "!dec:8,3"),
    ("arrangement", "!enum:rectangular|square|triangular"),
    ("seeds_per_hill", "!int"), ("germination_pct", "dec:5,2"), ("seed_weight_g_per_1000", "dec:10,3"),
], ["uniq:crop_id,system"])
t("crop_seasons", "Planting / harvest windows by region", [
    ("crop_id", "!fk:crops:cascade"), ("region", "!str:64"), ("season_name", "!str:64"),
    ("plant_start_month", "!int"), ("plant_end_month", "!int"),
    ("harvest_start_month", "int"), ("harvest_end_month", "int"),
])
t("crop_diseases", "Disease susceptibility", [
    ("crop_id", "!fk:crops:cascade"), ("disease_name", "!str"), ("pathogen", "str"),
    ("susceptibility", "!enum:low|medium|high"), ("soil_borne", "!bool"),
    ("survival_years", "dec:4,1"),
])
t("crop_pests", "Pest susceptibility", [
    ("crop_id", "!fk:crops:cascade"), ("pest_name", "!str"),
    ("susceptibility", "!enum:low|medium|high"), ("notes", "text"),
])

# --------------------------------------------------------------- layout
t("layouts", "2D/3D layout documents", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("field_id", "fk:fields:null"),
    ("name", "!str"), ("layout_type", "!str:64"),
    ("status", "!enum:draft|in_review|approved|published|archived"),
    ("current_version_id", "int"), ("approved_by", "fk:users:null"), ("approved_at", "dt"),
])
t("layout_versions", "Immutable layout snapshots (authoritative geometry for 2D and 3D)", [
    ("layout_id", "!fk:layouts:cascade"), ("version_no", "!int"),
    ("document", "!ltext"), ("checksum_sha256", "!str:64"), ("comment", "str:500"),
], ["uniq:layout_id,version_no"])
t("layout_layers", "Layers inside a layout", [
    ("layout_id", "!fk:layouts:cascade"), ("name", "!str"), ("z_order", "!int"),
    ("is_visible", "!bool"), ("is_locked", "!bool"),
])
t("layout_objects", "Objects (beds, roads, buildings, trees...) in a layout", [
    ("layout_id", "!fk:layouts:cascade"), ("layer_id", "fk:layout_layers:null"),
    ("object_uid", "!str:64"), ("object_type", "!str:64"),
    ("x_m", "!dec:12,3"), ("y_m", "!dec:12,3"), ("width_m", "dec:12,3"), ("length_m", "dec:12,3"),
    ("height_m", "dec:10,3"), ("rotation_deg", "dec:6,2"), ("crop_id", "fk:crops:null"),
    ("properties", "ltext"),
], ["uniq:layout_id,object_uid"])
t("crop_allocations", "Crop assigned to a field/plot for a season", [
    ("organization_id", ORG), ("farm_id", "!fk:farms"), ("field_id", "fk:fields"),
    ("plot_id", "fk:plots"), ("crop_id", "!fk:crops"), ("variety_id", "fk:crop_varieties:null"),
    ("allocated_area_m2", "!dec:16,2"), ("planting_date", "date"), ("expected_harvest_date", "date"),
    ("row_spacing_m", "dec:8,3"), ("plant_spacing_m", "dec:8,3"), ("plant_population", "int"),
    ("status", "!enum:planned|approved|planted|harvested|cancelled"), ("superseded_by", "int"),
])
t("planting_layouts", "Generated planting geometry for an allocation", [
    ("allocation_id", "!fk:crop_allocations:cascade"), ("arrangement", "!enum:rectangular|square|triangular"),
    ("row_orientation_deg", "dec:6,2"), ("headland_m", "dec:8,3"), ("border_m", "dec:8,3"),
    ("path_width_m", "dec:8,3"), ("usable_area_m2", "dec:16,2"), ("plant_count", "int"),
])
t("planting_beds", "Raised / flat beds", [
    ("planting_layout_id", "!fk:planting_layouts:cascade"), ("bed_no", "!int"),
    ("x_m", "!dec:12,3"), ("y_m", "!dec:12,3"), ("width_m", "!dec:8,3"), ("length_m", "!dec:10,3"),
    ("rows_per_bed", "!int"),
])
t("planting_rows", "Plant rows", [
    ("planting_layout_id", "!fk:planting_layouts:cascade"), ("bed_id", "fk:planting_beds:cascade"),
    ("row_no", "!int"), ("x1_m", "!dec:12,3"), ("y1_m", "!dec:12,3"), ("x2_m", "!dec:12,3"),
    ("y2_m", "!dec:12,3"), ("plant_count", "!int"),
])
t("plant_positions", "Individual plant / tree positions", [
    ("planting_row_id", "!fk:planting_rows:cascade"), ("position_no", "!int"),
    ("x_m", "!dec:12,3"), ("y_m", "!dec:12,3"), ("status", "!enum:planned|planted|missing|replaced|removed"),
    ("planted_on", "date"), ("tree_age_years", "dec:5,1"),
])
t("layout_constraints", "Validation constraints applied to a layout", [
    ("layout_id", "!fk:layouts:cascade"), ("constraint_type", "!str:64"),
    ("parameter_value", "str"), ("severity", "!enum:info|warning|error"),
])

# --------------------------------------------------------------- rotation & intercropping
t("rotation_plans", "Multi-season / multi-year rotation plans", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("field_id", "fk:fields:null"),
    ("name", "!str"), ("start_year", "!int"), ("cycle_years", "!int"),
    ("status", "!enum:draft|validated|approved|archived"), ("notes", "text"),
])
t("rotation_cycles", "Seasons inside a rotation plan", [
    ("rotation_plan_id", "!fk:rotation_plans:cascade"), ("sequence_no", "!int"),
    ("year_no", "!int"), ("season_name", "!str:64"),
], ["uniq:rotation_plan_id,sequence_no"])
t("rotation_assignments", "Crop per rotation cycle", [
    ("rotation_cycle_id", "!fk:rotation_cycles:cascade"), ("crop_id", "!fk:crops"),
    ("field_id", "fk:fields:null"), ("purpose", "str:64"),
])
t("crop_compatibility", "Pairwise crop compatibility (companion / antagonist)", [
    ("crop_a_id", "!fk:crops:cascade"), ("crop_b_id", "!fk:crops:cascade"),
    ("score", "!int"), ("relationship", "!enum:beneficial|neutral|antagonistic"),
    ("reason", "text"), ("source", "str"),
], ["uniq:crop_a_id,crop_b_id"])
t("intercrop_systems", "Intercropping system definitions", [
    ("organization_id", ORG), ("field_id", "fk:fields:null"), ("name", "!str"),
    ("system_type", "!enum:mixed|row|strip|relay|companion|alley|temporal"),
    ("strip_width_m", "dec:8,3"), ("notes", "text"),
])
t("intercrop_combinations", "Crops in an intercrop system", [
    ("intercrop_system_id", "!fk:intercrop_systems:cascade"), ("crop_id", "!fk:crops"),
    ("role", "!enum:main|secondary|cover|trap|support"), ("area_share_pct", "dec:5,2"),
    ("row_pattern", "str:64"), ("sowing_offset_days", "int"),
])
t("intercrop_relationships", "Evaluated relationship results for a system", [
    ("intercrop_system_id", "!fk:intercrop_systems:cascade"), ("factor", "!str:64"),
    ("score", "!dec:5,2"), ("explanation", "text"),
])
t("crop_conflicts", "Hard conflicts (allelopathy, shared disease, rotation)", [
    ("crop_a_id", "!fk:crops:cascade"), ("crop_b_id", "!fk:crops:cascade"),
    ("conflict_type", "!enum:allelopathy|shared_disease|shared_pest|rotation|operational"),
    ("severity", "!enum:warning|error"), ("description", "text"),
])

# --------------------------------------------------------------- soil & climate
t("soil_types", "Soil classification catalogue", [
    ("code", "!str:64"), ("name", "!str"), ("classification_system", "str:64"),
    ("texture_class", "str:64"), ("description", "text"),
], ["uniq:code"])
t("soil_zones", "Soil management zones", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("soil_type_id", "fk:soil_types:null"),
    ("name", "!str"), ("geojson", "ltext"), ("area_m2", "dec:16,2"),
])
t("soil_samples", "Soil samples", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("field_id", "fk:fields:null"),
    ("soil_zone_id", "fk:soil_zones:null"), ("sample_code", "!str:64"),
    ("sampled_on", "!date"), ("depth_from_cm", "dec:6,1"), ("depth_to_cm", "dec:6,1"),
    ("latitude", "lat"), ("longitude", "lng"), ("lab_name", "str"),
])
t("soil_test_results", "Laboratory results per sample", [
    ("soil_sample_id", "!fk:soil_samples:cascade"), ("texture_class", "str:64"),
    ("sand_pct", "dec:5,2"), ("silt_pct", "dec:5,2"), ("clay_pct", "dec:5,2"),
    ("ph", "dec:4,2"), ("organic_matter_pct", "dec:5,2"), ("n_mg_kg", "dec:10,3"),
    ("p_mg_kg", "dec:10,3"), ("k_mg_kg", "dec:10,3"), ("ec_ds_m", "dec:8,3"),
    ("moisture_pct", "dec:5,2"), ("bulk_density_g_cm3", "dec:5,3"),
    ("field_capacity_pct", "dec:5,2"), ("wilting_point_pct", "dec:5,2"),
])
t("climate_stations", "Local or virtual weather stations", [
    ("organization_id", ORG), ("farm_id", "fk:farms:null"), ("name", "!str"),
    ("latitude", "!lat"), ("longitude", "!lng"), ("elevation_m", "dec:8,2"),
    ("source", "str:64"),
])
t("climate_observations", "Daily observations (manual entry or local import)", [
    ("station_id", "!fk:climate_stations:cascade"), ("observed_on", "!date"),
    ("tmin_c", "dec:5,2"), ("tmax_c", "dec:5,2"), ("tmean_c", "dec:5,2"),
    ("rh_pct", "dec:5,2"), ("rain_mm", "dec:7,2"), ("wind_m_s", "dec:6,2"),
    ("solar_mj_m2", "dec:7,3"), ("et0_mm", "dec:6,2"), ("frost", "!bool"), ("gdd", "dec:6,2"),
], ["uniq:station_id,observed_on"])
t("weather_profiles", "Seasonal / long-term climate summaries", [
    ("organization_id", ORG), ("station_id", "fk:climate_stations:null"), ("name", "!str"),
    ("month", "!int"), ("tmean_c", "dec:5,2"), ("rain_mm", "dec:8,2"), ("et0_mm", "dec:8,2"),
    ("frost_days", "int"),
])
t("environmental_zones", "Controlled-environment or microclimate zones", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("name", "!str"),
    ("zone_type", "!enum:ventilation|lighting|temperature|humidity|air_circulation|microclimate"),
    ("target_min", "dec:10,3"), ("target_max", "dec:10,3"), ("unit", "str:16"), ("geojson", "ltext"),
])

# --------------------------------------------------------------- controlled environment
t("greenhouses", "Greenhouses and polyhouses", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("name", "!str"),
    ("structure_type", "!enum:greenhouse|polyhouse|shade_net|tunnel"), ("length_m", "!dec:10,2"),
    ("width_m", "!dec:10,2"), ("gutter_height_m", "dec:6,2"), ("ridge_height_m", "dec:6,2"),
    ("covering", "str:64"), ("orientation_deg", "dec:6,2"), ("x_m", "dec:12,3"), ("y_m", "dec:12,3"),
])
t("greenhouse_zones", "Zones inside a greenhouse", [
    ("greenhouse_id", "!fk:greenhouses:cascade"), ("name", "!str"),
    ("zone_type", "!enum:growing|walkway|ventilation|lighting|irrigation|propagation"),
    ("x_m", "dec:10,3"), ("y_m", "dec:10,3"), ("width_m", "dec:10,3"), ("length_m", "dec:10,3"),
])
t("growing_beds", "Beds in greenhouses / aquaponics / open field", [
    ("organization_id", ORG), ("greenhouse_id", "fk:greenhouses:cascade"),
    ("aquaponic_system_id", "int"), ("name", "!str"), ("x_m", "dec:10,3"), ("y_m", "dec:10,3"),
    ("width_m", "!dec:8,3"), ("length_m", "!dec:10,3"), ("crop_id", "fk:crops:null"),
    ("rows", "int"), ("plant_spacing_m", "dec:8,3"),
])
t("hydroponic_systems", "Hydroponic systems", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("greenhouse_id", "fk:greenhouses:null"),
    ("name", "!str"), ("system_type", "!enum:nft|dwc|drip|ebb_flow|vertical|aeroponic"),
    ("reservoir_volume_l", "dec:12,2"), ("flow_rate_l_min", "dec:10,3"),
    ("target_ph_min", "dec:4,2"), ("target_ph_max", "dec:4,2"),
    ("target_ec_min", "dec:6,3"), ("target_ec_max", "dec:6,3"),
])
t("hydroponic_channels", "Growing channels / rafts / gutters", [
    ("hydroponic_system_id", "!fk:hydroponic_systems:cascade"), ("channel_no", "!int"),
    ("length_m", "!dec:8,3"), ("hole_spacing_m", "!dec:6,3"), ("slope_pct", "dec:5,2"),
    ("crop_id", "fk:crops:null"), ("plant_sites", "int"),
])
t("aquaponic_systems", "Aquaponic systems", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("name", "!str"),
    ("fish_species", "str"), ("fish_tank_volume_l", "dec:12,2"), ("stocking_kg_m3", "dec:8,3"),
    ("grow_bed_area_m2", "dec:10,3"), ("filtration", "str"), ("layout_geojson", "ltext"),
])
t("vertical_facilities", "Vertical farming facilities", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("name", "!str"),
    ("length_m", "!dec:10,2"), ("width_m", "!dec:10,2"), ("height_m", "!dec:8,2"),
    ("floor_no", "int"), ("building_type", "str:64"),
])
t("vertical_racks", "Racks in a vertical facility", [
    ("vertical_facility_id", "!fk:vertical_facilities:cascade"), ("rack_code", "!str:64"),
    ("x_m", "dec:10,3"), ("y_m", "dec:10,3"), ("length_m", "!dec:8,3"), ("depth_m", "!dec:8,3"),
    ("height_m", "!dec:8,3"), ("shelf_count", "!int"),
])
t("vertical_shelves", "Shelves / growing layers", [
    ("vertical_rack_id", "!fk:vertical_racks:cascade"), ("level_no", "!int"),
    ("height_from_floor_m", "dec:6,3"), ("growing_area_m2", "dec:8,3"),
    ("crop_id", "fk:crops:null"), ("plants_per_m2", "dec:8,2"),
])
t("grow_lights", "Lighting fixtures", [
    ("organization_id", ORG), ("vertical_shelf_id", "fk:vertical_shelves:cascade"),
    ("greenhouse_zone_id", "fk:greenhouse_zones:cascade"), ("model", "str"),
    ("power_w", "dec:8,2"), ("ppfd_umol_m2_s", "dec:8,2"), ("photoperiod_h", "dec:4,2"),
])

# Additional (not in SRS 6.2): FR-013/014/015/016 "growing environment", "pH / EC monitoring"
# and "water quality" records need a home; the SRS table list has none.
t("environment_records", "ADDITIONAL: greenhouse / hydroponic / aquaponic / vertical-farm environment and water-quality readings", [
    ("organization_id", ORG),
    ("subject_type", "!enum:greenhouse|hydroponic_system|aquaponic_system|vertical_facility|environmental_zone"),
    ("subject_id", "!int"), ("recorded_at", "!dt"),
    ("air_temp_c", "dec:5,2"), ("rh_pct", "dec:5,2"), ("co2_ppm", "dec:7,1"), ("ppfd_umol_m2_s", "dec:7,1"),
    ("water_temp_c", "dec:5,2"), ("ph", "dec:4,2"), ("ec_ms_cm", "dec:6,3"), ("do_mg_l", "dec:6,2"),
    ("tan_mg_l", "dec:7,3"), ("nitrite_mg_l", "dec:7,3"), ("nitrate_mg_l", "dec:8,2"),
    ("out_of_range", "text"), ("notes", "text"),
], ["idx:subject_type,subject_id,recorded_at"])

# Additional (not in SRS 6.2): FR-014 "nutrient management" / FR-016 "nutrient distribution":
# nutrient-solution recipes per hydroponic system or vertical facility (fertiliser_plans needs a field allocation).
t("nutrient_solutions", "ADDITIONAL: nutrient-solution recipes for hydroponic / vertical / aquaponic systems", [
    ("organization_id", ORG),
    ("subject_type", "!enum:hydroponic_system|vertical_facility|aquaponic_system"),
    ("subject_id", "!int"), ("name", "!str"), ("preset", "str:64"), ("growth_stage", "str:64"),
    ("targets", "!text"), ("source_water", "text"), ("options", "text"), ("result", "!text"),
    ("ec_estimate_ms_cm", "dec:6,3"), ("status", "!enum:draft|approved|archived"),
    ("approved_by", "fk:users:null"), ("approved_at", "dt"), ("notes", "text"),
], ["idx:subject_type,subject_id,status"])

# --------------------------------------------------------------- irrigation & nutrients
t("water_sources", "Wells, tanks, ponds, mains", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("name", "!str"),
    ("source_type", "!enum:well|borehole|river|pond|tank|municipal|rainwater"),
    ("capacity_m3", "dec:14,3"), ("max_flow_m3_h", "dec:10,3"), ("ec_ds_m", "dec:6,3"),
    ("latitude", "lat"), ("longitude", "lng"),
])
t("irrigation_zones", "Irrigation zones", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("field_id", "fk:fields:null"),
    ("water_source_id", "fk:water_sources:null"), ("name", "!str"),
    ("method", "!enum:drip|sprinkler|micro_sprinkler|furrow|flood|pivot|subsurface"),
    ("area_m2", "dec:16,2"), ("efficiency_pct", "dec:5,2"), ("geojson", "ltext"),
])
t("irrigation_pipes", "Mains, sub-mains and laterals", [
    ("irrigation_zone_id", "!fk:irrigation_zones:cascade"),
    ("pipe_role", "!enum:main|sub_main|lateral|manifold"), ("material", "str:64"),
    ("inner_diameter_mm", "!dec:8,2"), ("length_m", "!dec:10,2"),
    ("hazen_williams_c", "dec:6,2"), ("geojson", "ltext"),
])
t("irrigation_valves", "Valves", [
    ("irrigation_zone_id", "!fk:irrigation_zones:cascade"), ("code", "!str:64"),
    ("valve_type", "str:64"), ("size_mm", "dec:8,2"), ("latitude", "lat"), ("longitude", "lng"),
])
t("irrigation_emitters", "Emitter / sprinkler specifications", [
    ("irrigation_zone_id", "!fk:irrigation_zones:cascade"), ("emitter_type", "!str:64"),
    ("flow_l_h", "!dec:8,3"), ("spacing_m", "dec:6,3"), ("lateral_spacing_m", "dec:6,3"),
    ("pressure_bar", "dec:6,3"), ("count", "int"),
])
t("irrigation_schedules", "Schedules (recommendations; never auto-actuated)", [
    ("irrigation_zone_id", "!fk:irrigation_zones:cascade"), ("start_date", "!date"),
    ("end_date", "date"), ("interval_days", "int"), ("depth_mm", "dec:7,2"),
    ("duration_min", "dec:8,2"), ("source", "!enum:manual|calculated|ai_recommended"),
    ("status", "!enum:draft|approved|archived"),
])
# Additional (not in SRS 6.2): FR-020 "pump records"; the SRS table list has no pump table.
t("pumps", "ADDITIONAL: pump records (equipment data only; CLIS never operates pumps)", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"),
    ("water_source_id", "fk:water_sources:null"), ("irrigation_zone_id", "fk:irrigation_zones:null"),
    ("name", "!str"), ("pump_type", "!enum:centrifugal|submersible|turbine|booster|solar|other"),
    ("make", "str"), ("model", "str"), ("rated_flow_m3_h", "dec:10,3"), ("rated_head_m", "dec:8,2"),
    ("power_kw", "dec:8,3"), ("efficiency_pct", "dec:5,2"), ("installed_on", "date"), ("notes", "text"),
])
t("fertilizer_products", "Fertiliser master data", [
    ("organization_id", "fk:organizations:cascade"), ("name", "!str"), ("form", "str:32"),
    ("n_pct", "!dec:5,2"), ("p2o5_pct", "!dec:5,2"), ("k2o_pct", "!dec:5,2"),
    ("s_pct", "dec:5,2"), ("ca_pct", "dec:5,2"), ("mg_pct", "dec:5,2"),
    ("price_per_kg", "dec:10,3"),
])
t("nutrient_requirements", "Crop nutrient uptake per yield", [
    ("crop_id", "!fk:crops:cascade"), ("target_yield_t_ha", "!dec:8,3"),
    ("n_kg_ha", "!dec:8,2"), ("p2o5_kg_ha", "!dec:8,2"), ("k2o_kg_ha", "!dec:8,2"),
    ("source", "str"),
])
t("fertilizer_plans", "Fertiliser / fertigation plans", [
    ("organization_id", ORG), ("allocation_id", "!fk:crop_allocations:cascade"),
    ("name", "!str"), ("method", "!enum:broadcast|banded|fertigation|foliar"),
    ("n_target_kg_ha", "dec:8,2"), ("p2o5_target_kg_ha", "dec:8,2"), ("k2o_target_kg_ha", "dec:8,2"),
    ("status", "!enum:draft|approved|archived"),
])
t("nutrient_applications", "Applied (or planned) fertiliser doses", [
    ("fertilizer_plan_id", "!fk:fertilizer_plans:cascade"), ("product_id", "!fk:fertilizer_products"),
    ("planned_date", "date"), ("applied_date", "date"), ("quantity_kg", "!dec:12,3"),
    ("growth_stage", "str:64"),
])

# --------------------------------------------------------------- operations & production
t("farm_operations", "Planned / recorded operations", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("field_id", "fk:fields:null"),
    ("allocation_id", "fk:crop_allocations:null"),
    ("operation_type", "!enum:land_preparation|seed_preparation|planting|irrigation|fertilization|cultivation|pest_management|disease_management|pruning|harvesting|post_harvest"),
    ("planned_date", "date"), ("completed_date", "date"),
    ("status", "!enum:planned|in_progress|done|cancelled"), ("notes", "text"),
])
t("operation_tasks", "Tasks within an operation", [
    ("operation_id", "!fk:farm_operations:cascade"), ("assigned_to", "fk:users:null"),
    ("description", "!str:500"), ("labor_hours", "dec:8,2"), ("machine_hours", "dec:8,2"),
    ("status", "!enum:open|done|cancelled"),
])
t("planting_records", "Actual planting records", [
    ("allocation_id", "!fk:crop_allocations:cascade"), ("planted_on", "!date"),
    ("seed_lot", "str:64"), ("seed_quantity_kg", "dec:10,3"), ("plants_established", "int"),
])
t("growth_observations", "Field scouting / growth observations", [
    ("allocation_id", "!fk:crop_allocations:cascade"), ("observed_on", "!date"),
    ("growth_stage", "str:64"), ("plant_height_cm", "dec:7,2"), ("canopy_cover_pct", "dec:5,2"),
    ("pest_pressure", "enum:none|low|medium|high"), ("disease_pressure", "enum:none|low|medium|high"),
    ("notes", "text"),
])
t("harvest_records", "Harvest events", [
    ("allocation_id", "!fk:crop_allocations:cascade"), ("harvested_on", "!date"),
    ("quantity_kg", "!dec:14,3"), ("grade", "str:32"), ("moisture_pct", "dec:5,2"),
])
t("yield_measurements", "Measured (actual) yields - kept distinct from predictions", [
    ("allocation_id", "!fk:crop_allocations:cascade"), ("measured_on", "!date"),
    ("area_m2", "!dec:16,2"), ("yield_kg", "!dec:14,3"), ("yield_t_ha", "!dec:10,4"),
    ("method", "!enum:full_harvest|sample_cut|estimate"),
])
t("production_batches", "Production batches (CEA cycles, lots)", [
    ("organization_id", ORG), ("allocation_id", "fk:crop_allocations:null"),
    ("batch_code", "!str:64"), ("start_date", "!date"), ("end_date", "date"),
    ("units_produced", "dec:14,3"), ("unit", "str:16"),
    # FR-013/016 production cycles: a batch can belong to a CEA facility instead of a field allocation
    ("facility_type", "enum:greenhouse|hydroponic_system|aquaponic_system|vertical_facility"),
    ("facility_id", "int"), ("crop_id", "fk:crops:null"),
    ("status", "!enum:planned|growing|harvested|cancelled"), ("notes", "text"),
], ["idx:facility_type,facility_id"])
t("inventory_items", "Seed, fertiliser, chemical and material stock", [
    ("organization_id", ORG), ("farm_id", "fk:farms:null"), ("name", "!str"),
    ("category", "!enum:seed|fertilizer|chemical|fuel|material|produce|other"),
    ("quantity", "!dec:14,3"), ("unit", "!str:16"), ("unit_cost", "dec:12,3"),
])
t("farm_expenses", "Costs", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("allocation_id", "fk:crop_allocations:null"),
    ("category", "!enum:seed|fertilizer|irrigation|labor|machinery|energy|chemical|other"),
    ("incurred_on", "!date"), ("amount", "!dec:14,2"), ("currency", "!str:3"), ("notes", "str:500"),
])
t("farm_revenues", "Revenues", [
    ("organization_id", ORG), ("farm_id", "!fk:farms:cascade"), ("allocation_id", "fk:crop_allocations:null"),
    ("received_on", "!date"), ("quantity_kg", "dec:14,3"), ("amount", "!dec:14,2"),
    ("currency", "!str:3"), ("buyer", "str"),
])

# --------------------------------------------------------------- AI
t("ai_models", "Registered model families", [
    ("code", "!str:64"), ("name", "!str"),
    ("task", "!enum:crop_suitability|crop_recommendation|yield_prediction|crop_classification|disease_risk|rotation|intercropping|irrigation|allocation|anomaly"),
    ("algorithm", "!str:64"), ("description", "text"),
], ["uniq:code"])
t("ai_datasets", "Training datasets (local files)", [
    ("organization_id", "fk:organizations:null"), ("name", "!str"), ("local_path", "!str:500"),
    ("row_count", "int"), ("checksum_sha256", "str:64"), ("quality_report", "ltext"),
])
t("ai_model_versions", "Versioned model artefacts", [
    ("model_id", "!fk:ai_models:cascade"), ("version", "!str:32"), ("dataset_id", "fk:ai_datasets:null"),
    ("artifact_path", "str:500"), ("metrics", "ltext"),
    ("status", "!enum:trained|evaluated|approved|deployed|retired|rolled_back"),
    ("approved_by", "fk:users:null"), ("deployed_at", "dt"),
], ["uniq:model_id,version"])
t("ai_training_jobs", "Asynchronous training jobs", [
    ("model_id", "!fk:ai_models"), ("dataset_id", "fk:ai_datasets:null"), ("job_uid", "!str:64"),
    ("status", "!enum:queued|running|succeeded|failed|cancelled"), ("progress_pct", "dec:5,2"),
    ("started_at", "dt"), ("finished_at", "dt"), ("log", "ltext"),
], ["uniq:job_uid"])
t("ai_predictions", "Every inference call (prediction history)", [
    ("organization_id", "fk:organizations:null"), ("model_version_id", "fk:ai_model_versions:null"),
    ("task", "!str:64"), ("input_refs", "text"), ("input_data", "ltext"), ("output_data", "ltext"),
    ("confidence", "dec:6,4"), ("requested_by", "fk:users:null"),
])
t("ai_recommendations", "Reviewable recommendations (never auto-applied)", [
    ("organization_id", ORG), ("prediction_id", "fk:ai_predictions:null"), ("recommendation_uid", "!str:64"),
    ("model_code", "!str:64"), ("model_version", "!str:32"), ("task", "!str:64"),
    ("input_refs", "text"), ("result", "ltext"), ("confidence", "dec:6,4"),
    ("uncertainty", "text"), ("explanation", "ltext"),
    ("approval_status", "!enum:pending|approved|rejected|superseded"),
    ("reviewed_by", "fk:users:null"), ("reviewed_at", "dt"), ("review_comment", "text"),
], ["uniq:recommendation_uid"])
t("ai_optimization_jobs", "Asynchronous optimisation jobs", [
    ("organization_id", ORG), ("job_uid", "!str:64"), ("task", "!str:64"),
    ("status", "!enum:queued|running|succeeded|failed|cancelled"), ("input_data", "ltext"),
    ("result", "ltext"), ("started_at", "dt"), ("finished_at", "dt"),
], ["uniq:job_uid"])
t("ai_evaluations", "Model evaluation results", [
    ("model_version_id", "!fk:ai_model_versions:cascade"), ("dataset_id", "fk:ai_datasets:null"),
    ("metric", "!str:64"), ("value", "!dec:14,6"), ("notes", "text"),
])
t("analytical_reports", "Generated reports (files stored locally)", [
    ("organization_id", ORG), ("report_type", "!str:64"), ("title", "!str"),
    ("parameters", "text"), ("format", "!enum:pdf|xlsx|csv|json|png|svg"),
    ("local_path", "str:500"), ("status", "!enum:queued|running|ready|failed"),
])


# ====================================================================== render
def col_sql(name, spec):
    notnull = spec.startswith("!")
    s = spec.lstrip("!")
    fk = None
    if s.startswith("fk:"):
        parts = s.split(":")
        fk = (parts[1], {"cascade": "CASCADE", "null": "SET NULL"}.get(parts[2] if len(parts) > 2 else "", "RESTRICT"))
        typ = "BIGINT UNSIGNED"
        if fk[1] == "SET NULL":
            notnull = False
    elif s.startswith("str"):
        typ = "VARCHAR(%s)" % (s.split(":")[1] if ":" in s else "191")
    elif s.startswith("dec"):
        typ = "DECIMAL(%s)" % (s.split(":")[1] if ":" in s else "14,4")
    elif s.startswith("enum:"):
        typ = "ENUM(%s)" % ",".join("'%s'" % v for v in s[5:].split("|"))
    else:
        typ = {"text": "TEXT", "ltext": "LONGTEXT", "lat": "DECIMAL(10,7)", "lng": "DECIMAL(10,7)",
               "int": "INT", "bool": "TINYINT(1)", "date": "DATE", "dt": "DATETIME"}[s]
    default = ""
    if notnull and s == "bool":
        default = " DEFAULT %d" % (1 if name.startswith("is_active") or name == "is_visible" else 0)
    elif notnull and s == "int" and name in ("failed_login_count", "z_order"):
        default = " DEFAULT 0"
    elif notnull and s.startswith("enum:"):
        default = " DEFAULT '%s'" % s[5:].split("|")[0]
    return "  `%s` %s%s%s" % (name, typ, " NOT NULL" if notnull else " NULL", default), fk


def render():
    names = [n for n, _, _, _ in T]
    assert len(names) == len(set(names)), "duplicate table"
    out = [
        "-- CLIS database schema - GENERATED by database/generate_schema.py. Do not edit by hand.",
        "-- Target: MySQL 5.6.3 (InnoDB). See generator header for baseline restrictions.",
        "CREATE DATABASE IF NOT EXISTS `clis_database` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;",
        "USE `clis_database`;",
        "SET FOREIGN_KEY_CHECKS = 0;", "",
    ]
    for name, comment, cols, keys in T:
        lines = ["  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT"]
        fks = []
        for c, spec in cols:
            sql, fk = col_sql(c, spec)
            lines.append(sql)
            if fk:
                assert fk[0] in names, "%s.%s -> unknown %s" % (name, c, fk[0])
                fks.append((c, fk))
        lines += ["  `created_by` BIGINT UNSIGNED NULL",
                  "  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP",
                  "  `updated_at` DATETIME NULL",
                  "  PRIMARY KEY (`id`)"]
        for k in keys:
            kind, colspec = k.split(":")
            kc = colspec.split(",")
            kn = ("uq_" if kind == "uniq" else "ix_") + "_".join(kc)
            lines.append("  %s `%s` (%s)" % ("UNIQUE KEY" if kind == "uniq" else "KEY", kn[:64],
                                             ", ".join("`%s`" % x for x in kc)))
        for c, (ref, rule) in fks:
            cn = ("fk_%s_%s" % (name, c))[:64]
            lines.append("  CONSTRAINT `%s` FOREIGN KEY (`%s`) REFERENCES `%s` (`id`) ON DELETE %s ON UPDATE RESTRICT"
                         % (cn, c, ref, rule))
        out.append("DROP TABLE IF EXISTS `%s`;" % name)
        out.append("CREATE TABLE `%s` (\n%s\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='%s';\n"
                   % (name, ",\n".join(lines), comment.replace("'", "''")))
    out.append("SET FOREIGN_KEY_CHECKS = 1;")
    return "\n".join(out) + "\n"


if __name__ == "__main__":
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "schema.sql"), "w", encoding="utf-8", newline="\n") as f:
        f.write(render())
    print("tables:", len(T))
