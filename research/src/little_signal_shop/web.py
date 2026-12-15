"""Serve Little Signal Shop and run its Python experiments from the browser."""

from __future__ import annotations

import argparse
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import asdict
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import logging
import os
from pathlib import Path
import re
import shutil
from statistics import mean
import subprocess
import sys
from threading import Lock
from time import sleep
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

from .environment import ShopEnvironment, generate_market
from .experiments.baseline_comparison import _source_revision, run_comparison
from .experiments.evaluate_dqn import DQN, load_frozen_controller, load_frozen_selection, run_evaluation
from .experiments.export_browser import export_browser, iter_replay_days
from .experiments.protocol import DEFAULT_CONFIG, load_protocol


ROOT = Path(__file__).resolve().parents[3]
TRAINING_CONFIG = DEFAULT_CONFIG.with_name("dqn-v1.json")
TRAINING_PARAMETERS = (
    "version", "episodes", "checkpoint_episodes", "gamma", "batch_size", "replay_capacity",
    "learning_starts", "train_every_steps", "target_update_steps", "epsilon_start", "epsilon_end",
    "epsilon_decay_episodes", "reward_scale_cents", "gradient_clip_norm",
)
BUNDLE = "browser-bundle.json"
ACTIVE = {"queued", "running"}
LOG = logging.getLogger(__name__)


class RequestError(ValueError):
    def __init__(self, status: HTTPStatus, message: str):
        super().__init__(message)
        self.status = status


def _write_json(path: Path, data: dict) -> None:
    pending = path.with_suffix(".pending")
    pending.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")
    for attempt in range(10):
        try:
            pending.replace(path)
            return
        except PermissionError as error:
            # Windows readers can momentarily prevent replacement of an open file.
            if getattr(error, "winerror", None) not in {5, 32, 33} or attempt == 9:
                raise
            sleep(0.05)


def _read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


@contextmanager
def _own_run_directory(root: Path) -> Iterator[None]:
    """Keep two local servers from writing to the same run history."""
    root.mkdir(parents=True, exist_ok=True)
    with (root / ".server.lock").open("a+b") as lock:
        lock.seek(0)
        try:
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise ValueError("another server is using this run directory") from error
        yield


class TrainingEvents:
    """Read only newly completed rows from the trainer's append-only files."""

    def __init__(self, folder: Path, settings: dict, seeds: list[int], validation_count: int):
        self.folders = [
            (candidate["id"], seed, folder / "checkpoints" / candidate["id"] / f"seed-{seed}")
            for candidate in settings["candidates"] for seed in seeds
        ]
        self.total = settings["episodes"] * len(self.folders)
        self.completed = 0
        self.validation_count = validation_count
        self.offsets: dict[Path, int] = {}
        self.validation: dict[tuple, dict[int, int]] = {}

    def _rows(self, path: Path) -> Iterator[dict]:
        try:
            stream = path.open("rb")
        except FileNotFoundError:
            return
        with stream:
            stream.seek(self.offsets.get(path, 0))
            while (line := stream.readline()).endswith(b"\n"):
                self.offsets[path] = stream.tell()
                yield json.loads(line)

    def collect(self) -> list[dict]:
        events = []
        for candidate, seed, folder in self.folders:
            recent = []
            for row in self._rows(folder / "training_log.jsonl"):
                recent.append({"type": "training", "candidate_id": candidate, "learning_seed": seed, **row})
                self.completed += 1
            for row in self._rows(folder / "validation_metrics.jsonl"):
                checkpoint = row["checkpoint_episode"]
                scores = self.validation.setdefault((candidate, seed, checkpoint), {})
                scores[row["market_seed"]] = row["final_net_worth_cents"]
                if len(scores) == self.validation_count:
                    recent.append({
                        "type": "validation", "candidate_id": candidate, "learning_seed": seed,
                        "checkpoint_episode": checkpoint, "mean_final_net_worth_cents": mean(scores.values()),
                    })
            events.extend(sorted(recent, key=lambda event: (
                event.get("episode", event.get("checkpoint_episode")), event["type"] == "validation",
            )))
        return events


class RunManager:
    """Own run status, saved events and the background workers for one server."""

    def __init__(self, root: Path, archive: Path, protocol: Path, training_config: Path, workers: int):
        self.root = root
        self.archive = archive
        self.protocol = protocol
        self.training_config = training_config
        self.workers = workers
        self.lock = Lock()
        self.runs: dict[str, dict] = {}
        self.sequence: dict[str, int] = {}
        for path in root.glob("*/run.json"):
            run = _read_json(path)
            if run["id"] != path.parent.name:
                continue
            if run["status"] in ACTIVE:
                run.update(status="failed", error="This run was interrupted when the server stopped.")
                _write_json(path, run)
            self.runs[run["id"]] = run
        self.executor = ThreadPoolExecutor(max_workers=2)

    def _get(self, ident: str) -> dict:
        if ident not in self.runs:
            raise RequestError(HTTPStatus.NOT_FOUND, "Run not found.")
        return self.runs[ident]

    def get(self, ident: str) -> dict:
        with self.lock:
            return self._get(ident).copy()

    def training_configuration(self, ident: str | None = None) -> dict:
        if ident is None:
            settings_path, protocol_path = self.training_config, self.protocol
        else:
            run = self.get(ident)
            if run["kind"] != "training":
                raise RequestError(HTTPStatus.NOT_FOUND, "This run has no training configuration.")
            snapshot = self.root / ident / "training"
            settings_path = snapshot / "training_config.json"
            protocol_path = snapshot / "protocol.json"

        try:
            settings = _read_json(settings_path)
            protocol, _ = load_protocol(protocol_path)
            training = {name: settings[name] for name in TRAINING_PARAMETERS}
            training["candidates"] = [
                {name: candidate[name] for name in ("id", "hidden_sizes", "learning_rate")}
                for candidate in settings["candidates"]
            ]
            response = {
                "training": training,
                "seeds": protocol["seeds"],
                "protocol_version": protocol["protocol_version"],
            }
            json.dumps(response, allow_nan=False)
            return response
        except (OSError, ValueError, KeyError, TypeError) as error:
            status = HTTPStatus.SERVICE_UNAVAILABLE if ident is None else HTTPStatus.NOT_FOUND
            raise RequestError(status, "The training configuration is not available.") from error

    def _training_source(self, requested: str | None = None) -> tuple[str, Path] | None:
        ordered = sorted(self.runs.values(), key=lambda run: run["created_at"], reverse=True)
        for run in ordered:
            if run["kind"] != "training" or run["status"] != "completed":
                continue
            training = self.root / run["id"] / "training"
            if requested in (None, run["id"]) and (training / "selection.json").is_file():
                return run["id"], training
        if requested in (None, "archive") and (self.archive / "selection.json").is_file():
            return "archive", self.archive
        return None

    def list(self) -> dict:
        with self.lock:
            return {
                "runs": sorted((run.copy() for run in self.runs.values()),
                               key=lambda run: run["created_at"], reverse=True),
                "live_available": self._training_source() is not None,
            }

    def start(self, request: dict) -> dict:
        kind = request.get("kind")
        source = None
        extra = {}
        with self.lock:
            if kind == "training":
                if set(request) != {"kind"}:
                    raise RequestError(HTTPStatus.BAD_REQUEST, "A training run only accepts its kind.")
            elif kind == "live":
                if set(request) - {"kind", "market_seed", "training_run_id"}:
                    raise RequestError(HTTPStatus.BAD_REQUEST, "Unexpected live run settings.")
                market_seed = request.get("market_seed", 3001)
                requested = request.get("training_run_id")
                if type(market_seed) is not int or not 0 <= market_seed <= 2_147_483_647:
                    raise RequestError(HTTPStatus.BAD_REQUEST, "Market seed must be an integer from 0 to 2147483647.")
                if requested is not None and not isinstance(requested, str):
                    raise RequestError(HTTPStatus.BAD_REQUEST, "Training run ID must be text.")
                source = self._training_source(requested)
                if source is None:
                    raise RequestError(HTTPStatus.CONFLICT, "Train a model before starting this live run.")
                extra = {"market_seed": market_seed, "training_run_id": source[0]}
            else:
                raise RequestError(HTTPStatus.BAD_REQUEST, "Run kind must be training or live.")
            if any(run["kind"] == kind and run["status"] in ACTIVE for run in self.runs.values()):
                raise RequestError(HTTPStatus.CONFLICT, f"A {kind} run is already in progress.")
            ident = uuid4().hex
            folder = self.root / ident
            folder.mkdir()
            data = {
                "id": ident, "kind": kind, "status": "queued", "stage": "queued",
                "created_at": datetime.now(timezone.utc).isoformat(), **extra,
            }
            _write_json(folder / "run.json", data)
            self.runs[ident] = data
            self.sequence[ident] = 0
            self.executor.submit(self._execute, ident, None if source is None else source[1])
            return data.copy()

    def events(self, ident: str, after: int) -> dict:
        with self.lock:
            self._get(ident)
            events_file = self.root / ident / "events.jsonl"
            events = []
            if events_file.is_file():
                with events_file.open(encoding="utf-8") as stream:
                    events = [
                        json.loads(line) for index, line in enumerate(stream, start=1)
                        if index > after and line.endswith("\n")
                    ]
            return {"events": events, "next_after": events[-1]["seq"] if events else after, "has_more": False}

    def bundle_path(self, ident: str) -> Path:
        run = self.get(ident)
        path = self.root / ident / BUNDLE
        if run["status"] != "completed" or "bundle_url" not in run or not path.is_file():
            raise RequestError(HTTPStatus.NOT_FOUND, "The evaluation bundle is not available.")
        return path

    def _update(self, ident: str, **changes) -> None:
        with self.lock:
            run = {**self._get(ident), **changes}
            _write_json(self.root / ident / "run.json", run)
            self.runs[ident] = run

    def _publish(self, ident: str, events: list[dict]) -> None:
        if not events:
            return
        with self.lock:
            sequence = self.sequence[ident]
            with (self.root / ident / "events.jsonl").open("a", encoding="utf-8", newline="\n") as stream:
                for event in events:
                    sequence += 1
                    stream.write(json.dumps({**event, "seq": sequence}, ensure_ascii=False, allow_nan=False) + "\n")
            self.sequence[ident] = sequence

    def _execute(self, ident: str, source: Path | None) -> None:
        try:
            if source is None:
                self._train(ident)
            else:
                self._live(ident, source)
        except Exception as error:
            LOG.exception("Run %s failed", ident)
            self._update(ident, status="failed", error=str(error) or type(error).__name__)

    def _train(self, ident: str) -> None:
        run_dir = self.root / ident
        baseline = run_dir / "baseline"
        training = run_dir / "training"
        evaluation = run_dir / "evaluation"
        self._update(ident, status="running", stage="baseline")
        protocol, _ = load_protocol(self.protocol)
        settings = _read_json(self.training_config)
        run_comparison(self.protocol, baseline)
        reader = TrainingEvents(training, settings, protocol["seeds"]["learning"], len(protocol["seeds"]["validation"]))
        self._update(ident, stage="training", progress={"completed": 0, "total": reader.total})
        command = [
            sys.executable, "-B", "-m", "little_signal_shop.experiments.train_dqn",
            "--protocol", str(self.protocol), "--config", str(self.training_config),
            "--validation-inputs", str(baseline / "market_inputs.json"),
            "--baseline-summary", str(baseline / "summary.json"),
            "--output", str(training), "--workers", str(self.workers),
        ]
        env = {**os.environ, "PYTHONPATH": str(ROOT / "research" / "src")}
        with (run_dir / "trainer.log").open("w", encoding="utf-8") as output:
            with subprocess.Popen(command, cwd=ROOT, env=env, stdout=output, stderr=subprocess.STDOUT) as process:
                while True:
                    try:
                        result = process.wait(timeout=0.25)
                    except subprocess.TimeoutExpired:
                        result = None
                    events = reader.collect()
                    self._publish(ident, events)
                    if events:
                        self._update(ident, progress={"completed": reader.completed, "total": reader.total})
                    if result is not None:
                        break
        if result != 0:
            raise RuntimeError("Model training failed. Check the run's trainer.log and verify PyTorch is installed.")
        if reader.completed != reader.total:
            raise RuntimeError("The trainer finished without all expected training results.")
        self._update(ident, stage="evaluation", progress=None)
        run_evaluation(training, evaluation, self.protocol)
        self._update(ident, stage="export")
        export_browser(evaluation, run_dir / BUNDLE, training)
        self._update(ident, status="completed", stage="complete", bundle_url=f"/api/runs/{ident}/bundle")

    def _live(self, ident: str, training: Path) -> None:
        self._update(ident, status="running", stage="live")
        protocol, config = load_protocol(training / "protocol.json")
        selection, _, checkpoints = load_frozen_selection(training, protocol)
        seed = selection["learning_seeds"][0]
        model_id, controller = load_frozen_controller(selection, seed, checkpoints[seed], config)
        market = generate_market(config, self.get(ident)["market_seed"])
        env = ShopEnvironment(config)
        episode = {
            "seed": market.seed, "input_id": market.input_id, "controller_id": DQN, "model_id": model_id,
            "learning_seed": seed, "initial_net_worth_cents": config.opening_cash_cents
            + config.opening_stock * config.unit_cost_cents,
        }
        self._publish(ident, [{"type": "live_start", "episode": episode, "config": asdict(config)}])
        self._update(ident, progress={"completed": 0, "total": config.days})

        def transitions() -> Iterator[dict]:
            observation = env.reset(market)
            while observation is not None:
                observation = env.step(controller(observation)).observation
                yield env.latest_transition()

        for day in iter_replay_days(transitions(), market, config):
            self._publish(ident, [{"type": "day", "day": day}])
            self._update(ident, progress={"completed": day["settlement"]["day"], "total": config.days})
        record = env.episode_record(_source_revision()[0], DQN, model_id)
        _write_json(self.root / ident / "episode.json", record)
        self._update(ident, status="completed", stage="complete",
                     final_net_worth_cents=record["final_net_worth_cents"])

    def close(self) -> None:
        self.executor.shutdown()


RUN_PATH = re.compile(r"/api/runs/([a-f0-9]{32})(?:/(events|bundle|configuration))?")
CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
}


def _static_file(path: str) -> Path:
    allowed_root = {"/", "/index.html", "/app.js", "/i18n.js", "/styles.css"}
    candidate = (ROOT / (path.removeprefix("/") or "index.html")).resolve()
    if (path in allowed_root and candidate.parent == ROOT) or (
        candidate.suffix in {".js", ".css"}
        and any(candidate.is_relative_to(ROOT / "src" / folder) for folder in ("ui", "replay"))
    ):
        if candidate.is_file():
            return candidate
    raise RequestError(HTTPStatus.NOT_FOUND, "Page not found.")


class AppServer(ThreadingHTTPServer):
    runs: RunManager


class AppHandler(BaseHTTPRequestHandler):
    server: AppServer

    def _json(self, status: HTTPStatus, body: dict) -> None:
        encoded = json.dumps(body, ensure_ascii=False, allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def _file(self, path: Path, content_type: str, attachment: bool = False) -> None:
        with path.open("rb") as stream:
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(path.stat().st_size))
            self.send_header("Cache-Control", "no-store")
            if attachment:
                self.send_header("Content-Disposition", f'attachment; filename="{BUNDLE}"')
            self.end_headers()
            shutil.copyfileobj(stream, self.wfile)

    def _dispatch(self, action) -> None:
        try:
            action()
        except RequestError as error:
            self._json(error.status, {"error": str(error)})
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self) -> None:
        self._dispatch(self._get)

    def _get(self) -> None:
        location = urlsplit(self.path)
        if location.path == "/api/runs":
            self._json(HTTPStatus.OK, self.server.runs.list())
            return
        if location.path == "/api/runs/training-configuration":
            self._json(HTTPStatus.OK, self.server.runs.training_configuration())
            return
        match = RUN_PATH.fullmatch(location.path)
        if match:
            ident, resource = match.groups()
            if resource == "events":
                try:
                    after = int(parse_qs(location.query).get("after", ["0"])[0])
                except ValueError as error:
                    raise RequestError(HTTPStatus.BAD_REQUEST, "Event cursor must be a nonnegative integer.") from error
                if after < 0:
                    raise RequestError(HTTPStatus.BAD_REQUEST, "Event cursor must be a nonnegative integer.")
                self._json(HTTPStatus.OK, self.server.runs.events(ident, after))
            elif resource == "bundle":
                self._file(self.server.runs.bundle_path(ident), "application/json", attachment=True)
            elif resource == "configuration":
                self._json(HTTPStatus.OK, self.server.runs.training_configuration(ident))
            else:
                self._json(HTTPStatus.OK, self.server.runs.get(ident))
            return
        path = _static_file(location.path)
        self._file(path, CONTENT_TYPES[path.suffix])

    def do_POST(self) -> None:
        self._dispatch(self._post)

    def _post(self) -> None:
        if urlsplit(self.path).path != "/api/runs":
            raise RequestError(HTTPStatus.NOT_FOUND, "Endpoint not found.")
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 2048 or self.headers.get_content_type() != "application/json":
                raise ValueError("invalid content")
            request = json.loads(self.rfile.read(size))
            if not isinstance(request, dict):
                raise ValueError("expected a JSON object")
        except (ValueError, UnicodeError) as error:
            raise RequestError(HTTPStatus.BAD_REQUEST, "Send a small JSON object.") from error
        self._json(HTTPStatus.ACCEPTED, self.server.runs.start(request))

    def log_request(self, code="-", size="-") -> None:
        if str(code).startswith(("4", "5")):
            super().log_request(code, size)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--runs-dir", type=Path, default=ROOT / "artifacts" / "web-runs")
    parser.add_argument("--archive-training", type=Path, default=ROOT / "artifacts" / "phase4-dqn")
    parser.add_argument("--protocol", type=Path, default=DEFAULT_CONFIG)
    parser.add_argument("--training-config", type=Path, default=TRAINING_CONFIG)
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()
    if args.workers < 1:
        parser.error("--workers must be positive")
    try:
        with AppServer((args.host, args.port), AppHandler) as server, _own_run_directory(args.runs_dir.resolve()):
            server.runs = RunManager(args.runs_dir.resolve(), args.archive_training.resolve(), args.protocol.resolve(),
                                     args.training_config.resolve(), args.workers)
            print(f"Little Signal Shop is available at http://{args.host}:{server.server_port}", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
            finally:
                server.runs.close()
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
