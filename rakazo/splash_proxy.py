#!/usr/bin/env python3
"""OpenAI-compatible proxy that switches Splash to each requested model."""

from __future__ import annotations

import hmac
import json
import logging
import os
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


def _env_path(name: str, default: Path) -> Path:
    value = os.environ.get(name, "").strip()
    return Path(value).expanduser() if value else default


ENV_FILE = _env_path("SPLASH_PROXY_ENV_FILE", Path.home() / "rakazo" / ".env")
SWITCH_SCRIPT = _env_path(
    "SPLASH_PROXY_SWITCH_SCRIPT",
    Path.home() / "Library/Application Support/Splash/splash-switch.sh",
)
UPSTREAM = os.environ.get("SPLASH_PROXY_UPSTREAM", "http://127.0.0.1:8000").rstrip("/")
HOST = os.environ.get("SPLASH_PROXY_HOST", "0.0.0.0")  # Docker reaches the Mac through host.docker.internal.
PORT = int(os.environ.get("SPLASH_PROXY_PORT", "8001"))
MAX_BODY = 100 * 1024 * 1024
SWITCH_TIMEOUT = 620
READY_TIMEOUT = 620
FORWARD_TIMEOUT = 1800

# One switch at a time, and one in-flight request at a time: Splash serves a single model.
SWITCH_LOCK = threading.Lock()
REQUEST_LOCK = threading.Lock()


def read_dotenv(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        values[key.strip()] = value
    return values


def upstream_model(api_key: str) -> str | None:
    request = Request(
        f"{UPSTREAM}/v1/models",
        headers={"Authorization": f"Bearer {api_key}"},
    )
    try:
        with urlopen(request, timeout=5) as response:
            models = json.load(response).get("data", [])
            return models[0].get("id") if models else None
    except Exception:
        return None


def ensure_model(model: str, api_key: str) -> None:
    """Splash loads one model, so switch to `model` and wait until it reports ready."""
    if upstream_model(api_key) == model:
        return

    result = subprocess.run(
        [str(SWITCH_SCRIPT), model],
        capture_output=True,
        text=True,
        timeout=SWITCH_TIMEOUT,
        check=False,
    )
    if result.returncode:
        detail = result.stderr.strip() or result.stdout.strip() or "switch command failed"
        raise RuntimeError(detail[-1000:])

    deadline = time.monotonic() + READY_TIMEOUT
    while time.monotonic() < deadline:
        if upstream_model(api_key) == model:
            logging.info("Splash ready: %s", model)
            return
        time.sleep(1)
    raise TimeoutError(f"Splash did not report {model} ready within {READY_TIMEOUT}s")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def log_message(self, fmt: str, *args: object) -> None:
        logging.info("%s %s", self.client_address[0], fmt % args)

    def do_GET(self) -> None:
        path = urlsplit(self.path).path
        if path == "/health":
            self._json(200, {"ok": True})
            return
        # A model list is a read of state, not a run: answer it without queueing behind
        # the request that is switching Splash, which can take minutes.
        if path in {"/v1/models", "/models"}:
            if not self._authorized():
                self._json(401, {"error": {"message": "Unauthorized"}})
                return
            self._forward(None)
            return
        self._handle()

    def do_POST(self) -> None:
        self._handle()

    def _authorized(self) -> bool:
        api_key = read_dotenv(ENV_FILE).get("RAKAZO_LOCAL_MODELS_API_KEY", "").strip()
        return bool(api_key) and hmac.compare_digest(
            self.headers.get("Authorization", ""), f"Bearer {api_key}"
        )

    def _json(self, code: int, value: dict[str, object]) -> None:
        body = json.dumps(value).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)

    def _handle(self) -> None:
        settings = read_dotenv(ENV_FILE)
        api_key = settings.get("RAKAZO_LOCAL_MODELS_API_KEY", "").strip()
        if not api_key or not hmac.compare_digest(
            self.headers.get("Authorization", ""), f"Bearer {api_key}"
        ):
            self._json(401, {"error": {"message": "Unauthorized"}})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._json(400, {"error": {"message": "Invalid Content-Length"}})
            return
        if length < 0 or length > MAX_BODY:
            self._json(413, {"error": {"message": "Request body is too large"}})
            return

        body = self.rfile.read(length) if length else None
        requested_model: str | None = None
        if body and self.command == "POST":
            try:
                payload = json.loads(body)
                if isinstance(payload, dict) and isinstance(payload.get("model"), str):
                    requested_model = payload["model"]
            except (json.JSONDecodeError, UnicodeDecodeError):
                self._json(400, {"error": {"message": "Expected a JSON request body"}})
                return

        allowed = {
            model.strip()
            for model in settings.get("RAKAZO_LOCAL_MODELS", "").split(",")
            if model.strip()
        }
        if requested_model and requested_model not in allowed:
            self._json(400, {"error": {"message": "Model is not enabled in Rakazo"}})
            return

        with SWITCH_LOCK:
            try:
                if requested_model:
                    ensure_model(requested_model, api_key)
                with REQUEST_LOCK:
                    self._forward(body)
            except (OSError, RuntimeError, TimeoutError, URLError, subprocess.TimeoutExpired) as exc:
                logging.error("Request failed: %s", exc)
                self._json(503, {"error": {"message": "Splash model switch or connection failed"}})

    def _forward(self, body: bytes | None) -> None:
        headers = {
            name: value
            for name, value in self.headers.items()
            if name.lower() in {"authorization", "content-type", "accept", "user-agent"}
        }
        request = Request(
            f"{UPSTREAM}{self.path}",
            data=body,
            headers=headers,
            method=self.command,
        )
        try:
            response = urlopen(request, timeout=FORWARD_TIMEOUT)
        except HTTPError as error:
            response = error
        except URLError as error:
            raise RuntimeError("Could not reach Splash") from error

        with response:
            self.send_response(response.status)
            for name in ("Content-Type", "Cache-Control", "X-Request-Id", "OpenAI-Processing-Ms"):
                value = response.headers.get(name)
                if value:
                    self.send_header(name, value)
            self.send_header("Connection", "close")
            self.end_headers()
            while chunk := response.read(64 * 1024):
                self.wfile.write(chunk)
                self.wfile.flush()


def main() -> None:
    if not ENV_FILE.is_file():
        raise SystemExit(f"Rakazo environment file not found: {ENV_FILE}")
    if not SWITCH_SCRIPT.is_file():
        raise SystemExit(f"Splash switch helper not found: {SWITCH_SCRIPT}")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    logging.info("Listening on %s:%s; upstream is %s", HOST, PORT, UPSTREAM)
    server.serve_forever()


if __name__ == "__main__":
    main()