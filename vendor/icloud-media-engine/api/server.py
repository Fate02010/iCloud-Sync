"""Token-gated localhost API for the embedded engine."""

from __future__ import annotations

import json
import os
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import NoReturn


def serve(token: str) -> NoReturn:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            if not self._authorized():
                return
            if self.path == "/albums":
                self._json(HTTPStatus.OK, [])
                return
            self._json(HTTPStatus.NOT_FOUND, {"error": "not_found"})

        def do_POST(self) -> None:
            if not self._authorized():
                return
            if self.path == "/media":
                self._json(HTTPStatus.OK, {"items": []})
                return
            if self.path == "/authorize":
                self._json(HTTPStatus.NOT_IMPLEMENTED, {"error": "authorization_not_initialized"})
                return
            self._json(HTTPStatus.NOT_FOUND, {"error": "not_found"})

        def _authorized(self) -> bool:
            if self.headers.get("Authorization") == f"Bearer {token}":
                return True
            self.send_response(HTTPStatus.UNAUTHORIZED)
            self.end_headers()
            return False

        def _json(self, status: HTTPStatus, body: object) -> None:
            encoded = json.dumps(body).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

        def log_message(self, _format: str, *_args: object) -> None:
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    ready_fd = int(os.environ["ICLOUD_ENGINE_READY_FD"])
    with os.fdopen(ready_fd, "w", encoding="utf-8", closefd=False) as ready:
        ready.write(json.dumps({"port": server.server_port}) + "\n")
        ready.flush()
    server.serve_forever()
