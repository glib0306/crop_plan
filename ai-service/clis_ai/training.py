"""FR-031 local model training and registry (CPU only).

Training needs scikit-learn (optional dependency). Everything else in the AI
service works with the standard library. Models are stored as pickle files under
ai-service/models/<CODE>/<version>/ next to a metadata.json describing the
dataset checksum and evaluation metrics, so a deployment can be traced back.

Dataset format (CSV with header):
  yield_prediction : ph,temp_mean_c,rainfall_mm,organic_matter_pct,plant_density_m2,crop_code,yield_t_ha
  crop_suitability : ph,temp_mean_c,rainfall_mm,...,crop_code,suitable (0/1)
The last column is the target; crop_code is one-hot encoded.
"""
import csv
import datetime
import hashlib
import json
import os
import pickle
import random

MODELS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "models"))


def sklearn_available():
    try:
        import sklearn  # noqa: F401
        return True
    except ImportError:
        return False


def _load_csv(path):
    with open(path, newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    if len(rows) < 30:
        raise ValueError("dataset has %d rows; at least 30 are needed to train and evaluate" % len(rows))
    return rows


def _encode(rows, target):
    cats = sorted(set(r.get("crop_code", "") for r in rows))
    feats = [k for k in rows[0].keys() if k not in (target, "crop_code")]
    X, y, dropped = [], [], 0
    for r in rows:
        try:
            vec = [float(r[k]) for k in feats] + [1.0 if r.get("crop_code", "") == c else 0.0 for c in cats]
            X.append(vec)
            y.append(float(r[target]))
        except (TypeError, ValueError):
            dropped += 1  # data cleaning: rows with missing/non-numeric values are dropped
    return X, y, feats + ["crop=" + c for c in cats], dropped


def train(model_code, task, algorithm, dataset_path):
    if not sklearn_available():
        raise RuntimeError("scikit-learn is not installed in the AI service. Install it from the local wheel cache "
                           "(pip install --no-index --find-links vendor/python scikit-learn) and retry.")
    if not os.path.isfile(dataset_path):
        raise ValueError("dataset not found: %s" % dataset_path)
    from sklearn.ensemble import GradientBoostingClassifier, IsolationForest, RandomForestClassifier, RandomForestRegressor
    from sklearn.metrics import accuracy_score, mean_absolute_error, r2_score
    rows = _load_csv(dataset_path)
    target = list(rows[0].keys())[-1]
    X, y, names, dropped = _encode(rows, target)
    idx = list(range(len(X)))
    random.Random(42).shuffle(idx)
    cut = int(len(idx) * 0.8)
    tr, te = idx[:cut], idx[cut:]
    Xtr, ytr, Xte, yte = [X[i] for i in tr], [y[i] for i in tr], [X[i] for i in te], [y[i] for i in te]
    if task == "yield_prediction":
        model = RandomForestRegressor(n_estimators=200, random_state=42, n_jobs=1)
        model.fit(Xtr, ytr)
        pred = model.predict(Xte)
        metrics = {"mae_t_ha": round(float(mean_absolute_error(yte, pred)), 4), "r2": round(float(r2_score(yte, pred)), 4)}
    elif task in ("crop_suitability", "crop_recommendation", "disease_risk", "crop_classification"):
        model = GradientBoostingClassifier(random_state=42) if algorithm == "gradient_boosting" else RandomForestClassifier(n_estimators=200, random_state=42)
        model.fit(Xtr, [int(v) for v in ytr])
        metrics = {"accuracy": round(float(accuracy_score([int(v) for v in yte], model.predict(Xte))), 4)}
    elif task == "anomaly":
        model = IsolationForest(random_state=42).fit(X)
        metrics = {"note": "unsupervised; review flagged records manually"}
    else:
        raise ValueError("task %s is rule-based or optimisation-based and is not trained" % task)
    metrics.update({"train_rows": len(Xtr), "test_rows": len(Xte), "dropped_rows": dropped})
    version = datetime.datetime.utcnow().strftime("%Y%m%d.%H%M%S")
    out_dir = os.path.join(MODELS_DIR, model_code, version)
    os.makedirs(out_dir)
    model_path = os.path.join(out_dir, "model.pkl")
    with open(model_path, "wb") as f:
        pickle.dump({"model": model, "features": names, "target": target}, f)
    with open(dataset_path, "rb") as f:
        checksum = hashlib.sha256(f.read()).hexdigest()
    model_sha = _sha256(model_path)
    meta = {"model_code": model_code, "version": version, "task": task, "algorithm": algorithm, "dataset": dataset_path,
            "dataset_sha256": checksum, "model_sha256": model_sha, "metrics": metrics, "features": names, "trained_at": version}
    with open(os.path.join(out_dir, "metadata.json"), "w") as f:
        json.dump(meta, f, indent=1)
    # the checksum travels with the metrics so the backend can pass it back when the version is deployed
    metrics["model_sha256"] = model_sha
    return {"version": version, "artifact_path": model_path, "metrics": metrics}


def _sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# ----------------------------------------------------------------- deployed models (FR-031)
_CACHE = {}


class ModelUnavailable(Exception):
    """The deployed model cannot be used; callers fall back to the rule model and say why."""


def load_deployed(info):
    """Load a deployed model artefact safely.

    Pickle files can execute code when loaded, so a file is only loaded when:
      * it resolves (after symlinks) to <MODELS_DIR>/<model_code>/<version>/model.pkl,
      * its metadata.json names the same model code and version, and
      * its SHA-256 matches the checksum written at training time (and the one the backend
        stored for the version, when given).
    """
    code, version = str(info.get("code") or ""), str(info.get("version") or "")
    path = info.get("artifact_path") or ""
    if not code or not version or not path:
        raise ModelUnavailable("deployed model information is incomplete")
    real = os.path.realpath(path)
    expected = os.path.realpath(os.path.join(MODELS_DIR, code, version, "model.pkl"))
    if real != expected:
        raise ModelUnavailable("artefact is not in the AI service's own models folder for %s %s" % (code, version))
    if not os.path.isfile(real):
        raise ModelUnavailable("artefact file is missing for %s %s" % (code, version))
    meta_path = os.path.join(os.path.dirname(real), "metadata.json")
    if not os.path.isfile(meta_path):
        raise ModelUnavailable("metadata.json is missing for %s %s" % (code, version))
    with open(meta_path, encoding="utf-8") as f:
        meta = json.load(f)
    if meta.get("model_code") != code or str(meta.get("version")) != version:
        raise ModelUnavailable("metadata does not match %s %s" % (code, version))
    stored = meta.get("model_sha256")
    given = info.get("sha256")
    if not stored and not given:
        raise ModelUnavailable("artefact has no stored checksum (trained before checksums were recorded); retrain it")
    actual = _sha256(real)
    for want in (stored, given):
        if want and want != actual:
            raise ModelUnavailable("checksum mismatch for %s %s: the file was changed after training" % (code, version))
    key = (code, version, actual)
    if key not in _CACHE:
        if not sklearn_available():
            raise ModelUnavailable("scikit-learn is not installed")
        with open(real, "rb") as f:
            _CACHE.clear()  # keep one model in memory at a time per process
            _CACHE[key] = pickle.load(f)
    bundle = _CACHE[key]
    return bundle, meta


def feature_vector(features, values, crop_code):
    """Build the training feature order; returns (vector, missing names)."""
    vec, missing = [], []
    for name in features:
        if name.startswith("crop="):
            vec.append(1.0 if name[5:] == crop_code else 0.0)
            continue
        v = values.get(name)
        if v is None or v == "":
            missing.append(name)
            vec.append(0.0)
        else:
            try:
                vec.append(float(v))
            except (TypeError, ValueError):
                missing.append(name)
                vec.append(0.0)
    if not any(n == "crop=" + crop_code for n in features) and any(n.startswith("crop=") for n in features):
        missing.append("crop %s (not in the training data)" % crop_code)
    return vec, missing


def predict_regression(info, values, crop_code):
    """Point estimate and an approximate 80% interval from the spread of the forest's trees."""
    bundle, meta = load_deployed(info)
    vec, missing = feature_vector(bundle["features"], values, crop_code)
    if missing:
        raise ModelUnavailable("inputs needed by %s %s are missing: %s" % (info["code"], info["version"], ", ".join(missing)))
    model = bundle["model"]
    est = float(model.predict([vec])[0])
    spread = None
    trees = getattr(model, "estimators_", None)
    if trees is not None and len(trees) > 1:
        preds = [float(t.predict([vec])[0]) for t in trees]
        mean = sum(preds) / len(preds)
        spread = (sum((p - mean) ** 2 for p in preds) / (len(preds) - 1)) ** 0.5
    return est, spread, meta


def predict_probability(info, values, crop_code):
    bundle, meta = load_deployed(info)
    vec, missing = feature_vector(bundle["features"], values, crop_code)
    if missing:
        raise ModelUnavailable("inputs needed by %s %s are missing: %s" % (info["code"], info["version"], ", ".join(missing)))
    model = bundle["model"]
    if not hasattr(model, "predict_proba"):
        raise ModelUnavailable("model has no probability output")
    proba = model.predict_proba([vec])[0]
    classes = list(getattr(model, "classes_", [0, 1]))
    return float(proba[classes.index(1)]) if 1 in classes else float(proba[-1]), meta


def list_local_models():
    out = []
    if not os.path.isdir(MODELS_DIR):
        return out
    for code in sorted(os.listdir(MODELS_DIR)):
        d = os.path.join(MODELS_DIR, code)
        if os.path.isdir(d):
            for v in sorted(os.listdir(d)):
                meta = os.path.join(d, v, "metadata.json")
                if os.path.isfile(meta):
                    with open(meta) as f:
                        out.append(json.load(f))
    return out
