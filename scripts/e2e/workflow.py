"""End-to-end workflow through the real API.

WARNING: this CREATES test farms, users, roles and records. Run it only against a TEST database, never production.
Usage: python workflow.py <admin password>    (CLIS_API overrides http://127.0.0.1:4000/api/v1)
Exit code 1 if any check failed.
"""
import json, sys, base64, random
from client import Client, summary, FAIL

c = Client()
s, d = c.login('admin', sys.argv[1])
assert s == 200, d
ids = {}
tag = str(random.randint(1000, 9999))


def first(x, key='id'):
    if isinstance(x, list):
        return x[0][key] if x else None
    return x.get(key) if isinstance(x, dict) else None


# ---- farm + boundary + fields
lon, lat = 36.80, -1.30
def sq(x0, y0, dx, dy):
    return {'type': 'Polygon', 'coordinates': [[[x0, y0], [x0 + dx, y0], [x0 + dx, y0 + dy], [x0, y0 + dy], [x0, y0]]]}

s, farm = c.post('/farms', {'code': 'F' + tag, 'name': 'Test Farm ' + tag, 'farm_type': 'mixed', 'latitude': lat, 'longitude': lon,
                            'address': 'Test road', 'owner_name': 'Owner', 'ownership_type': 'owned', 'elevation_m': 1600}, label='farm create')
F = ids['farm'] = first(farm)
c.put('/farms/%s/boundary' % F, {'boundary': sq(lon, lat, 0.01, 0.01)}, label='farm boundary')
c.put('/farms/%s/boundary' % F, {'boundary': sq(lon, lat, 0.011, 0.01)}, label='farm boundary v2')
c.get('/farms/%s/boundary' % F, label='boundary history')
s, parcel = c.post('/land-parcels', {'farm_id': F, 'parcel_number': 'P' + tag, 'name': 'Parcel', 'boundary': sq(lon, lat, 0.01, 0.01)}, label='parcel')
P = first(parcel)
s, f1 = c.post('/farms/%s/fields' % F, {'code': 'A1', 'name': 'Field A1', 'boundary': sq(lon + 0.001, lat + 0.001, 0.003, 0.003),
                                        'unusable_area_m2': 500, 'parcel_id': P}, label='field create')
FLD = ids['field'] = first(f1)
s, f2 = c.post('/farms/%s/fields' % F, {'code': 'A2', 'name': 'Field A2', 'boundary': sq(lon + 0.005, lat + 0.001, 0.003, 0.003)}, label='field2 create')
FLD2 = first(f2)
c.put('/farms/%s/fields/%s' % (F, FLD), {'name': 'Field A1 renamed', 'status': 'prepared', 'code': 'A1'}, label='field edit')
c.put('/farms/%s/fields/%s' % (F, FLD2), {'parent_field_id': FLD2, 'code': 'A2', 'name': 'x', 'status': 'planned'}, expect=[400], label='field self-parent rejected')
c.get('/farms/%s/fields/%s/history' % (F, FLD), label='field history')
c.get('/farms/%s/land-utilization' % F, label='land util')
c.put('/farms/%s' % F, {'name': 'Test Farm renamed ' + tag}, label='farm edit')

# ---- plots
c.post('/plots/subdivide', {'field_id': FLD, 'rows': 2, 'cols': 3, 'angle_deg': 0, 'save': False}, label='subdivide preview')
s, plots = c.post('/plots/subdivide', {'field_id': FLD, 'rows': 2, 'cols': 3, 'angle_deg': 0, 'save': True}, label='subdivide save')
s, plotlist = c.get('/plots?field_id=%s&limit=500' % FLD, label='plots list')
PLOT = first(plotlist)

# ---- GIS
gj = {'type': 'FeatureCollection', 'features': [
    {'type': 'Feature', 'properties': {'name': 'Well 1'}, 'geometry': {'type': 'Point', 'coordinates': [lon + 0.002, lat + 0.002]}},
    {'type': 'Feature', 'properties': {'name': 'Road'}, 'geometry': {'type': 'LineString', 'coordinates': [[lon, lat], [lon + 0.01, lat + 0.01]]}}]}
s, layer = c.post('/gis/import-file', {'layer_name': 'Imported ' + tag, 'farm_id': F, 'filename': 'x.geojson',
                                       'data_base64': base64.b64encode(json.dumps(gj).encode()).decode()}, label='gis import')
s, layers = c.get('/gis/layers?farm_id=%s' % F, label='layers')
LAY = first(layers)
s, nl = c.post('/gis/layers', {'name': 'Drawn ' + tag, 'farm_id': F}, label='new layer')
s, feat = c.post('/gis/features', {'layer_id': first(nl) or LAY, 'name': 'Gate', 'geometry': {'type': 'Point', 'coordinates': [lon + 0.004, lat + 0.004]}}, label='feature add')
FT = first(feat)
if FT:
    c.put('/gis/features/%s' % FT, {'name': 'Gate 2'}, label='feature rename')
c.get('/gis/features?layer_id=%s' % LAY, label='features list')
c.post('/gis/analysis', {'operation': 'within', 'geometry': sq(lon, lat, 0.005, 0.005), 'layer_id': LAY}, label='analysis within')
c.post('/gis/analysis', {'operation': 'nearest', 'point': [lon, lat], 'layer_id': LAY}, label='analysis nearest')
c.post('/gis/measure-area', {'geometry': sq(lon, lat, 0.01, 0.01)}, label='measure area')
c.post('/gis/measure-distance', {'coordinates': [[lon, lat], [lon + 0.01, lat]]}, label='measure distance')
c.post('/gis/transform', {'from': 'EPSG:4326', 'to': 'EPSG:32737', 'coordinates': [[lon, lat]]}, label='transform')

# ---- crops
s, crops = c.get('/crops?limit=500')
code2id = {x['code']: x['id'] for x in crops}
TOM = code2id.get('TOMATO') or crops[0]['id']
MAIZE = code2id.get('MAIZE') or crops[1]['id']
s, newcrop = c.post('/crops', {'code': 'C' + tag, 'common_name': 'Test crop ' + tag, 'scientific_name': 'Testus cropus', 'category': 'vegetable', 'family_id': crops[0].get('family_id') or 1,
                               'growth_duration_days': 90}, label='crop create')
CR = first(newcrop)
if CR:
    c.put('/crops/%s' % CR, {'common_name': 'Test crop edited'}, label='crop edit')
    c.put('/crops/%s/requirements' % CR, {'min_temp_c': 10, 'max_temp_c': 30, 'min_ph': 5.5, 'max_ph': 7}, label='crop requirements')
    c.post('/crops/%s/varieties' % CR, {'name': 'Var A'}, label='variety')
c.get('/crops/%s' % TOM, label='crop detail')

# ---- allocation
c.post('/crop-allocations/calculate', {'gross_area': 2000, 'field_id': FLD, 'crop_id': TOM, 'allocated_area_m2': 2000, 'row_spacing_m': 0.9, 'plant_spacing_m': 0.5,
                                       'planting_date': '2027-03-01'}, label='alloc calculate')
s, al = c.post('/crop-allocations', {'farm_id': F, 'field_id': FLD, 'crop_id': TOM, 'allocated_area_m2': 2000, 'row_spacing_m': 0.9, 'plant_spacing_m': 0.5,
                                     'planting_date': '2027-03-01'}, label='alloc create')
A = ids['alloc'] = first(al)
s, al2 = c.post('/crop-allocations', {'farm_id': F, 'field_id': FLD2, 'crop_id': MAIZE, 'allocated_area_m2': 3000, 'row_spacing_m': 0.75, 'plant_spacing_m': 0.25,
                                      'planting_date': '2027-03-10'}, label='alloc2 create')
A2 = first(al2)
c.post('/crop-allocations', {'farm_id': F, 'field_id': FLD, 'crop_id': TOM, 'allocated_area_m2': 9e7, 'planting_date': '2027-03-01'}, expect=[400], label='alloc too big rejected')
for st in ['approved', 'planted']:
    c.put('/crop-allocations/%s/status' % A, {'status': st}, label='alloc ' + st)
c.post('/crop-allocations/compare', {'allocation_ids': [x for x in [A, A2] if x], 'alternatives': [{'crop_id': MAIZE, 'area_m2': 2000, 'planting_date': '2027-04-01', 'price_per_t': 300, 'cost': 500}]}, label='alloc compare')
c.get('/crop-allocations/history?field_id=%s' % FLD, label='alloc history')

# ---- layout
s, lay = c.post('/layouts', {'farm_id': F, 'field_id': FLD, 'name': 'Layout ' + tag, 'layout_type': 'field'}, label='layout create')
L = ids['layout'] = (lay or {}).get('layout', {}).get('id') if isinstance(lay, dict) else None
c.get('/layouts/%s/field-geometry' % L, label='layout field geometry')
doc = {'schema': 'clis.layout/1', 'units': 'm', 'field': {'width': 300, 'length': 300},
       'objects': [{'id': 'b1', 'type': 'bed', 'x': 10, 'y': 10, 'w': 1.2, 'l': 50, 'rotation': 0, 'crop_code': 'TOMATO', 'row_spacing': 0.6, 'plant_spacing': 0.5}]}
c.post('/layouts/%s/versions' % L, {'document': doc, 'comment': 'v1'}, label='layout save v1')
c.post('/layouts/%s/validate' % L, {'document': doc, 'format': 'svg'}, label='layout validate')
c.put('/layouts/%s' % L, {'status': 'in_review'}, label='layout in_review')
c.put('/layouts/%s' % L, {'status': 'approved'}, label='layout approve')
c.put('/layouts/%s' % L, {'status': 'published'}, label='layout publish')
c.post('/layouts/%s/versions' % L, {'document': doc, 'comment': 'v2'}, label='layout save v2 after publish')
s, lj = c.get('/layouts/%s' % L, label='layout get')
if isinstance(lj, dict) and lj.get('layout', {}).get('status') != 'draft':
    FAIL.append(('layout', 'CHECK', 'status after edit', lj.get('layout', {}).get('status'), 'expected draft'))
c.post('/layouts/%s/export-record' % L, {'format': 'svg'}, label='layout export record')
c.post('/layouts/%s/export' % L, {'format': 'svg'}, label='layout export')

# ---- rotation / intercrop
c.post('/rotation-plans/check', {'crops': ['TOMATO', 'TOMATO', 'MAIZE']}, label='rotation check')
s, rp = c.post('/rotation-plans', {'farm_id': F, 'field_id': FLD, 'name': 'Rot ' + tag, 'start_year': 2027, 'seasons_per_year': 1, 'seasons': [{'season_name': 'Year 1', 'crop_id': MAIZE}, {'season_name': 'Year 2', 'crop_id': TOM}]}, label='rotation plan')
c.post('/rotation-plans/compare', {'scenarios': [{'name': 'a', 'crops': ['MAIZE', 'TOMATO']}, {'name': 'b', 'crops': ['TOMATO', 'TOMATO']}], 'seasons_per_year': 1}, label='rotation compare')
c.post('/intercropping/evaluate', {'crops': ['MAIZE', 'TOMATO'], 'system_type': 'row'}, label='intercrop evaluate')
c.post('/intercropping/recommend', {'crop': 'MAIZE'}, label='intercrop recommend')

# ---- climate
s, stn = c.post('/climate/stations', {'name': 'Station ' + tag, 'farm_id': F, 'latitude': lat, 'longitude': lon, 'elevation_m': 1600}, label='station')
ST = ids['station'] = first(stn)
c.post('/climate/stations/%s/import' % ST, {'rows': [{'observed_on': '2027-01-01', 'tmin_c': 12, 'tmax_c': 26, 'rain_mm': 3},
                                                                  {'observed_on': '2027-01-02', 'tmin_c': 11, 'tmax_c': 27, 'rain_mm': 0}]}, label='climate import')
c.post('/climate/stations/%s/import' % ST, {'rows': [{'observed_on': 'bad', 'tmin_c': 12}]}, expect=[400], label='climate bad rejected')
c.get('/climate/observations?station_id=%s' % ST, label='observations')
# a second observation for the same station and date is refused with a clear message, also when an edit would create one
s, o1 = c.post('/climate/observations', {'station_id': ST, 'observed_on': '2027-02-01', 'tmin_c': 10, 'tmax_c': 25}, label='observation')
s, dup = c.post('/climate/observations', {'station_id': ST, 'observed_on': '2027-02-01', 'tmin_c': 9, 'tmax_c': 24}, expect=[400], label='duplicate observation refused')
if 'already has an observation' not in json.dumps(dup):
    FAIL.append(('duplicate observation', 'POST', '/climate/observations', s, 'unclear message: %s' % json.dumps(dup)[:200]))
s, obs = c.get('/climate/observations?station_id=%s' % ST, label='observations again')
jan1 = [o for o in (obs or []) if str(o.get('observed_on', '')).startswith('2027-01-01')]
if jan1:
    s, e = c.put('/climate/observations/%s' % jan1[0]['id'], {'observed_on': '2027-02-01'}, expect=[400], label='edit onto an existing date refused (not a 500)')
c.get('/climate/stations/%s/summary' % ST, label='climate monthly')

# ---- soil
c.post('/soil/samples', {'farm_id': F, 'field_id': FLD, 'sample_code': 'S' + tag, 'sampled_on': '2027-01-05', 'depth_from_cm': 0, 'depth_to_cm': 30,
                         'result': {'sand_pct': 40, 'silt_pct': 40, 'clay_pct': 20, 'ph': 6.4, 'organic_matter_pct': 2.5}}, label='soil sample')
c.post('/soil/samples', {'farm_id': F, 'field_id': FLD, 'sample_code': 'S2' + tag, 'sampled_on': '2027-01-05', 'result': {'sand_pct': 60, 'silt_pct': 60, 'clay_pct': 20}}, expect=[400], label='soil sum rejected')
c.post('/soil/zones', {'farm_id': F, 'name': 'Zone ' + tag}, label='soil zone')

# ---- nutrients
s, prods = c.get('/nutrients/products')
c.post('/nutrients/calculate', {'crop_id': TOM, 'area_ha': 0.2, 'soil_p_mg_kg': 12, 'soil_k_mg_kg': 120}, label='fert calculate')
s, plan = c.post('/nutrients/plans', {'allocation_id': A, 'method': 'broadcast', 'name': 'Plan ' + tag, 'n_kg_ha': 150, 'p2o5_kg_ha': 60, 'k2o_kg_ha': 120}, label='fert plan')
PL = ids['plan'] = first(plan)
if PL and prods:
    c.post('/nutrients/applications', {'fertilizer_plan_id': PL, 'product_id': prods[0]['id'], 'applied_on': '2027-03-05', 'quantity_kg': 20, 'rate_kg_ha': 100}, label='fert application')

# ---- irrigation
s, ws = c.post('/irrigation/water-sources', {'farm_id': F, 'name': 'Well ' + tag, 'source_type': 'well', 'capacity_m3': 500, 'ec_ds_m': 0.6}, label='water source')
s, z = c.post('/irrigation/zones', {'farm_id': F, 'field_id': FLD, 'name': 'Zone ' + tag, 'method': 'drip', 'area_m2': 2000, 'water_source_id': first(ws)}, label='irr zone')
Z = first(z)
net = {'nodes': [{'id': 'n1', 'kind': 'source', 'x': 0, 'y': 0, 'z': 0, 'supply_head_m': 30},
                 {'id': 'n2', 'kind': 'outlet', 'x': 50, 'y': 0, 'z': 0, 'emitter_type': 'drip 2 L/h x 400', 'flow_l_h': 800, 'min_pressure_bar': 1}],
       'pipes': [{'id': 'p1', 'from': 'n1', 'to': 'n2', 'role': 'main', 'material': 'PE', 'inner_diameter_mm': 32, 'c': 140}],
       'minor_loss_pct': 10, 'max_velocity_m_s': 1.5, 'pump_efficiency_pct': 65}
if Z:
    c.post('/irrigation/zones/%s/network' % Z, {'network': net}, label='network save')
    c.post('/irrigation/network/analyze', {'network': net}, label='network analyze')
s, pump = c.post('/irrigation/pumps', {'farm_id': F, 'name': 'Pump ' + tag, 'pump_type': 'centrifugal', 'rated_flow_m3_h': 5, 'rated_head_m': 40, 'power_kw': 1.5}, label='pump')
s, sch = c.post('/irrigation/schedules', {'irrigation_zone_id': Z, 'start_date': '2027-03-10', 'end_date': '2027-03-20', 'basis': 'manual', 'depth_mm': 5}, label='schedule')
SC = first(sch)
if SC:
    c.put('/irrigation/schedules/%s/status' % SC, {'status': 'approved'}, label='schedule approve')
c.post('/irrigation/calculate', {'et0_mm_day': 5, 'kc': 1.05, 'area_m2': 2000, 'method': 'drip', 'period_days': 7}, label='irrigation calc')

# ---- facilities
s, gh = c.post('/greenhouses', {'farm_id': F, 'name': 'GH ' + tag, 'structure_type': 'tunnel', 'length_m': 30, 'width_m': 8, 'height_m': 4}, label='greenhouse')
GH = ids['greenhouse'] = first(gh)
s, hy = c.post('/hydroponics', {'farm_id': F, 'name': 'Hydro ' + tag, 'system_type': 'nft', 'channels': 10, 'channel_length_m': 6, 'plant_spacing_m': 0.2}, label='hydroponic')
HY = first(hy)
s, vf = c.post('/vertical-farms', {'farm_id': F, 'name': 'VF ' + tag, 'length_m': 12, 'width_m': 6, 'height_m': 4, 'racks': 4, 'shelves_per_rack': 5, 'shelf_length_m': 2, 'shelf_width_m': 0.6}, label='vertical')
VF = first(vf)
c.post('/aquaponics', {'farm_id': F, 'name': 'Aqua ' + tag, 'fish_species': 'tilapia', 'fish_tank_volume_l': 5000, 'stocking_kg_m3': 20, 'grow_bed_area_m2': 10}, label='aquaponics')
c.post('/greenhouses/environmental-zones', {'farm_id': F, 'name': 'EZ ' + tag, 'zone_type': 'temperature', 'target_temp_min_c': 18, 'target_temp_max_c': 28}, label='env zone')
if HY:
    c.post('/environment-records', {'subject_type': 'hydroponic_system', 'subject_id': HY, 'recorded_at': '2026-12-01 10:00:00', 'temperature_c': 24, 'ec_ms_cm': 1.8, 'ph': 6}, label='env record')
    c.get('/environment-records?subject_type=hydroponic_system&subject_id=%s' % HY, label='env records list')
    c.get('/nutrient-solutions/reservoir/hydroponic/%s' % HY, label='reservoir')
s, presets = c.get('/nutrient-solutions/presets')
PRESET_T = [p for p in presets['presets'] if p.get('code', p.get('id')) == 'hoagland2'][0].get('targets') if isinstance(presets, dict) else {'N': 200}
s, calc = c.post('/nutrient-solutions/calculate', {'name': 'calc', 'targets': PRESET_T, 'water': {'HCO3': 120, 'Ca': 20}}, label='solution calc')
if HY:
    s, ns = c.post('/nutrient-solutions', {'subject_type': 'hydroponic_system', 'subject_id': HY, 'name': 'Recipe ' + tag, 'preset': 'hoagland2', 'targets': PRESET_T, 'water': {'HCO3': 120}}, label='solution save')
    NS = first(ns)
    if NS:
        c.put('/nutrient-solutions/%s/status' % NS, {'status': 'approved'}, label='solution approve')
        c.delete('/nutrient-solutions/%s' % NS, expect=[400, 409], label='approved delete rejected')
    c.get('/nutrient-solutions?subject_type=hydroponic_system&subject_id=%s' % HY, label='solutions list')
if VF:
    c.post('/vertical-farms/%s/layout' % VF, {'rack_length': 2, 'rack_depth': 0.6, 'aisle_width': 1, 'shelf_pitch': 0.5, 'save': True}, label='vertical layout')
    c.get('/nutrient-solutions/distribution/vertical/%s' % VF, label='vertical distribution')

# ---- operations / inventory
s, op = c.post('/operations', {'farm_id': F, 'field_id': FLD, 'allocation_id': A, 'operation_type': 'cultivation', 'planned_date': '2027-03-15', 'title': 'Weed ' + tag}, label='operation')
OP = ids['op'] = first(op)
if OP:
    c.post('/operations/tasks', {'operation_id': OP, 'description': 'Task 1'}, label='op task')
    c.put('/operations/%s' % OP, {'status': 'in_progress'}, label='op start')
    c.put('/operations/%s' % OP, {'status': 'done'}, label='op done')
c.post('/inventory', {'farm_id': F, 'name': 'Seed ' + tag, 'category': 'seed', 'quantity': 10, 'unit': 'kg', 'unit_cost': 4}, label='inventory')

# ---- harvest
c.post('/harvest/planting-records', {'allocation_id': A, 'planted_on': '2027-03-01', 'plants_planted': 4000}, label='planting record')
c.post('/harvest/growth-observations', {'allocation_id': A, 'observed_on': '2027-04-01', 'growth_stage': 'vegetative', 'plant_height_cm': 30}, label='growth obs')
c.post('/harvest/records', {'allocation_id': A, 'harvested_on': '2027-06-01', 'quantity_kg': 5000, 'quality_grade': 'A'}, label='harvest record')
c.post('/harvest/yields', {'allocation_id': A, 'measured_on': '2027-06-02', 'area_m2': 2000, 'yield_kg': 5000, 'method': 'full_harvest'}, label='yield measured')
c.get('/harvest/history?farm_id=%s' % F, label='harvest history')
c.post('/production-batches', {'facility_type': 'hydroponic_system', 'facility_id': HY, 'crop_id': TOM, 'batch_code': 'B' + tag, 'start_date': '2027-03-01'}, label='batch')

# ---- economics
c.post('/economics/expenses', {'farm_id': F, 'allocation_id': A, 'category': 'seed', 'amount': 1200, 'currency': 'USD', 'incurred_on': '2027-03-01'}, label='expense')
c.post('/economics/revenues', {'farm_id': F, 'allocation_id': A, 'crop_id': TOM, 'quantity_kg': 5000, 'price_per_kg': 0.6, 'amount': 3000, 'currency': 'USD', 'received_on': '2027-06-05'}, label='revenue')
c.get('/economics/summary', label='econ summary')
c.post('/economics/scenario', {'scenarios': [{'name': 'a', 'area_ha': 1, 'yield_t_ha': 25, 'price_per_t': 600, 'costs_per_ha': {'seed': 500, 'labor': 900}}]}, label='scenario')
c.post('/economics/calc/seed-cost', {'area_ha': 0.2, 'price_per_kg': 100, 'row_spacing_m': 0.9, 'plant_spacing_m': 0.5, 'seeds_per_hill': 1, 'germination_pct': 90, 'thousand_seed_weight_g': 3, 'plants_per_ha': 22000}, label='seed cost')
c.post('/economics/calc/energy-cost', {'flow_m3_h': 5, 'head_m': 40, 'efficiency_pct': 60, 'hours_per_irrigation': 2, 'irrigations': 50, 'tariff_per_kwh': 0.2}, label='energy cost')

# ---- AI
c.post('/ai/crop-suitability', {'field_id': FLD}, label='ai suitability')
c.post('/ai/yield-prediction', {'allocation_id': A}, label='ai yield')
c.post('/ai/irrigation', {'crop': 'TOMATO', 'area_m2': 2000, 'days_after_planting': 40, 'available_water_mm': 50, 'field_id': FLD}, label='ai irrigation')
c.post('/ai/rotation', {'field_id': FLD, 'seasons': 3}, label='ai rotation')
c.post('/ai/crop-allocation', {'total_area_m2': 10000, 'crops': [{'code': 'TOMATO'}, {'code': 'MAIZE'}], 'field_id': FLD}, label='ai allocation')
s, recs = c.get('/ai/recommendations?status=pending', label='ai queue')
# every AI result must reach the review queue (SRS 9.5), also when a super administrator ran it
if not (isinstance(recs, list) and len(recs) >= 4):
    FAIL.append(('ai queue', 'GET', '/ai/recommendations?status=pending', s, 'expected the 4 results above to be pending review, found %s' % (len(recs) if isinstance(recs, list) else recs)))
else:
    c.post('/ai/recommendations/%s/review' % recs[0]['recommendation_uid'], {'decision': 'approved', 'comment': 'ok'}, label='ai review')
c.get('/ai/predictions', label='ai predictions')

# ---- admin
s, roles = c.get('/users/roles')
s, u = c.post('/users', {'username': 'op' + tag, 'full_name': 'Operator ' + tag, 'email': 'op%s@example.test' % tag, 'user_category': 'operator',
                         'roles': ['operator'], 'password': 'TempPassw0rd!' + tag}, label='user create')
c.post('/users/roles', {'code': 'r' + tag, 'name': 'Role ' + tag, 'permissions': ['farms.view', 'fields.view']}, label='role create')
c.get('/audit-logs?limit=200', label='audit')
c.post('/branches', {'code': 'BR' + tag, 'name': 'Branch ' + tag}, label='branch')

# ---- operator permission check
op_c = Client()
s, d = op_c.login('op' + tag, 'TempPassw0rd!' + tag)
if s == 200:
    op_c.get('/farms', expect=[403], label='operator must change pw first')
    op_c.post('/auth/change-password', {'current_password': 'TempPassw0rd!' + tag, 'new_password': 'NewPassw0rd!' + tag + 'x'}, label='operator change pw')
    op_c.get('/farms', label='operator farms')
    op_c.post('/farms', {'code': 'X' + tag, 'name': 'nope'}, expect=[403], label='operator cannot create farm')
    op_c.get('/audit-logs?limit=5', expect=[403], label='operator no audit')

# ---- reports with data
s, reps = c.get('/reports')
for r in (reps or []):
    c.get('/reports/%s' % r, label='report ' + r)
    c.get('/reports/%s.xlsx' % r, label='report xlsx ' + r, quiet=True)

json.dump(ids, open('ids.json', 'w'))
summary()
sys.exit(1 if FAIL else 0)
