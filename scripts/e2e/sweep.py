"""GET every list endpoint the UI uses, plus every report. Read-only.
Usage: python sweep.py <admin password> [ids.json written by workflow.py]
Set CLIS_API to test another address (default http://127.0.0.1:4000/api/v1)."""
import json, sys
from client import Client, summary

ids = json.load(open(sys.argv[2])) if len(sys.argv) > 2 else {}
F = ids.get('farm', 1); A = ids.get('alloc', 1); ST = ids.get('station', 1); GH = ids.get('greenhouse', 1)
PL = ids.get('plan', 1); OP = ids.get('op', 1); FLD = ids.get('field', 1); L = ids.get('layout', 1)
PATHS = [
    '/auth/profile', '/auth/permissions', '/auth/sessions', '/dashboard', '/reports', '/backups', '/audit-logs?limit=50',
    '/organizations', '/users', '/users/roles', '/users/permissions', '/users/sessions', '/branches?limit=500',
    '/farms', '/farms/%d' % F, '/farms/%d/fields' % F, '/farms/%d/land-utilization' % F,
    '/gis/layers', '/layouts', '/layouts/%d' % L,
    '/crops?limit=500', '/crops/families', '/crops/1',
    '/crop-allocations', '/crop-allocations/history?field_id=%d' % FLD,
    '/rotation-plans', '/climate/stations?limit=200', '/climate/observations?station_id=%d' % ST,
    '/greenhouses', '/greenhouses/zones?greenhouse_id=%d&limit=500' % GH,
    '/greenhouses/environmental-zones?farm_id=%d&limit=500' % F, '/hydroponics', '/vertical-farms', '/aquaponics',
    '/harvest/growth-observations?allocation_id=%d' % A, '/harvest/planting-records?allocation_id=%d' % A,
    '/harvest/records?allocation_id=%d' % A, '/harvest/yields?allocation_id=%d' % A,
    '/irrigation/pumps?farm_id=%d&limit=500' % F, '/irrigation/zones?farm_id=%d&limit=500' % F, '/irrigation/schedules',
    '/irrigation/water-sources?limit=500', '/nutrients/applications?fertilizer_plan_id=%d' % PL, '/nutrients/plans?limit=200',
    '/nutrients/products', '/operations/tasks?operation_id=%d' % OP, '/operations?limit=200',
    '/production-batches?limit=200', '/soil/types', '/soil/zones?farm_id=%d&limit=500' % F, '/soil/samples',
    '/economics/expenses?limit=500', '/economics/revenues?limit=500', '/economics/summary', '/inventory?limit=500',
    '/land-parcels?limit=500', '/plots?field_id=%d&limit=500' % FLD, '/environment-records?subject_type=greenhouse&subject_id=%d' % GH, '/nutrient-solutions/presets',
    '/ai/models', '/ai/recommendations', '/ai/predictions',
]
c = Client()
s, d = c.login('admin', sys.argv[1])
print('login', s, d and d.get('must_change_password'))
for p in PATHS:
    c.get(p, label='sweep')
s, reps = c.get('/reports')
for r in (reps or []):
    c.get('/reports/%s' % r, label='report')
summary()
from client import FAIL
sys.exit(1 if FAIL else 0)
