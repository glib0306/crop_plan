"""Minimal CLIS API client for end-to-end checks (cookie session + CSRF)."""
import json, os, sys, urllib.request, urllib.error, http.cookiejar

BASE = os.environ.get('CLIS_API', 'http://127.0.0.1:4000/api/v1')
FAIL = []
OK = [0]


class Client:
    def __init__(self):
        self.jar = http.cookiejar.CookieJar()
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.csrf = None

    def call(self, method, path, body=None, expect=None, label=None, quiet=False):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(BASE + path, data=data, method=method)
        req.add_header('Content-Type', 'application/json')
        if self.csrf:
            req.add_header('X-CSRF-Token', self.csrf)
        try:
            with self.op.open(req, timeout=60) as r:
                status, raw = r.status, r.read()
        except urllib.error.HTTPError as e:
            status, raw = e.code, e.read()
        try:
            js = json.loads(raw.decode('utf-8')) if raw else None
        except Exception:
            js = {'_raw': raw[:300].decode('utf-8', 'replace')}
        good = (status in expect) if expect else (200 <= status < 300)
        if good:
            OK[0] += 1
        else:
            FAIL.append((label or '', method, path, status, json.dumps(js)[:400]))
            if not quiet:
                print('  FAIL %s %s %s -> %s %s' % (label or '', method, path, status, json.dumps(js)[:300]))
        return status, (js.get('data') if isinstance(js, dict) and 'data' in js else js)

    def get(self, p, **k): return self.call('GET', p, **k)
    def post(self, p, b=None, **k): return self.call('POST', p, b if b is not None else {}, **k)
    def put(self, p, b=None, **k): return self.call('PUT', p, b if b is not None else {}, **k)
    def delete(self, p, **k): return self.call('DELETE', p, **k)

    def login(self, user, pw):
        s, d = self.post('/auth/login', {'username': user, 'password': pw}, label='login')
        if s == 200:
            self.csrf = d['csrfToken']
        return s, d


def summary():
    print('\n==== %d ok, %d failed' % (OK[0], len(FAIL)))
    for f in FAIL:
        print(' - [%s] %s %s -> %s %s' % f)
