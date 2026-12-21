"""CLIS local AI service (Python 3.7, standard library HTTP server, CPU only).

Run:  python -m clis_ai.server            (from the ai-service folder)
Binds to 127.0.0.1 by default: only the Express backend should call it (SRS 10).
"""
import json
import logging
import os
import sys
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import agronomy, optimize, suitability, training

HOST = os.environ.get("AI_HOST", "127.0.0.1")
PORT = int(os.environ.get("AI_PORT", "5001"))
MAX_BODY = 10 * 1024 * 1024
log = logging.getLogger("clis_ai")


ROUTES = {
    "/v1/crop-suitability": lambda b: suitability.recommend_with_model(b.get("site") or {}, b["crops"], b.get("deployed_model")),
    "/v1/yield-prediction": lambda b: agronomy.predict_yield(b["crop"], float(b["area_m2"]), b.get("plant_population"), b.get("site") or {},
                                                             b.get("planting_date"), b.get("management"), b.get("deployed_model")),
    "/v1/irrigation": agronomy.irrigation_advice,
    "/v1/rotation": agronomy.recommend_rotation,
    "/v1/crop-allocation": optimize.optimise_allocation,
    "/v1/train": lambda b: training.train(b["model_code"], b["task"], b["algorithm"], b["dataset_path"]),
}


class Handler(BaseHTTPRequestHandler):
    server_version = "CLIS-AI/1.0"

    def _send(self, status, obj):
        data = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, fmt, *args):  # route through logging instead of stderr spam
        log.info("%s %s", self.address_string(), fmt % args)

    def do_GET(self):
        if self.path == "/health":
            return self._send(200, {"status": "ok", "python": sys.version.split()[0], "sklearn": training.sklearn_available(),
                                    "endpoints": sorted(ROUTES), "local_models": len(training.list_local_models())})
        if self.path == "/v1/models":
            return self._send(200, {"models": training.list_local_models()})
        self._send(404, {"error": "not found"})

    def do_POST(self):
        fn = ROUTES.get(self.path)
        if not fn:
            return self._send(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length > MAX_BODY:
                return self._send(413, {"error": "request too large"})
            body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
            return self._send(200, fn(body))
        except (KeyError, ValueError, TypeError) as e:
            return self._send(400, {"error": "invalid input: %s" % e})
        except RuntimeError as e:
            return self._send(400, {"error": str(e)})
        except Exception:  # pragma: no cover
            log.error(traceback.format_exc())
            return self._send(500, {"error": "internal AI service error"})


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    log.info("CLIS AI service on http://%s:%d (sklearn available: %s)", HOST, PORT, training.sklearn_available())
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
