"""Token-gated localhost API for the embedded engine."""

from __future__ import annotations

import json
import os
from pathlib import Path
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
from typing import NoReturn

from pyicloud_ipd.base import PyiCloudService
from pyicloud_ipd.asset_version import AssetVersionSize


def serve(token: str) -> NoReturn:
    state: dict[str, object] = {"icloud": None}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            if not self._authorized():
                return
            if self.path == "/albums":
                self._json(HTTPStatus.OK, albums(state["icloud"]))
                return
            if self.path == "/auth/status":
                self._json(HTTPStatus.OK, auth_status(state["icloud"]))
                return
            if self.path.startswith("/thumbnail/"):
                self._thumbnail(state["icloud"])
                return
            if self.path.startswith("/download/"):
                self._original(state["icloud"])
                return
            if self.path == "/authorization":
                self._authorization_page()
                return
            self._json(HTTPStatus.NOT_FOUND, {"error": "not_found"})

        def do_POST(self) -> None:
            if not self._authorized():
                return
            if self.path == "/media":
                self._json(HTTPStatus.OK, media_page(state["icloud"], self._body()))
                return
            if self.path == "/authorize":
                self._json(HTTPStatus.OK, {"authorizationUrl": f"http://127.0.0.1:{server.server_port}/authorization"})
                return
            if self.path == "/authorization":
                fields = parse_qs(self._body().decode("utf-8"))
                apple_id = fields.get("apple_id", [""])[0]
                password = fields.get("password", [""])[0]
                if not apple_id or not password:
                    self._authorization_page("Apple ID and password are required.")
                    return
                try:
                    cookie_directory = os.environ.get("ICLOUD_ENGINE_DATA_DIR")
                    if cookie_directory:
                        Path(cookie_directory).mkdir(mode=0o700, parents=True, exist_ok=True)
                    state["icloud"] = PyiCloudService("com", apple_id, lambda: password, cookie_directory=cookie_directory)
                    self._authorization_page("Authorization started. Complete any Apple verification prompt, then return to iCloud Sync.")
                except Exception:
                    self._authorization_page("Apple authorization could not be completed. Check your account settings and try again.")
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

        def _body(self) -> bytes:
            length = int(self.headers.get("Content-Length", "0"))
            return self.rfile.read(length)

        def _authorization_page(self, message: str = "Sign in directly with Apple in this local authorization page.") -> None:
            body = f"""<!doctype html><html><body><h1>iCloud Sync</h1><p>{message}</p><form method=\"post\"><label>Apple ID <input name=\"apple_id\" autocomplete=\"username\"></label><label>Password <input name=\"password\" type=\"password\" autocomplete=\"current-password\"></label><button type=\"submit\">Continue</button></form></body></html>""".encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _thumbnail(self, icloud: object) -> None:
            asset = find_asset(icloud, self.path.split("/", 2)[2].split("?", 1)[0])
            if asset is None:
                self._json(HTTPStatus.NOT_FOUND, {"error": "not_found"})
                return
            versions = asset.versions
            version = versions.get(AssetVersionSize.THUMB) or versions.get(AssetVersionSize.MEDIUM)
            if version is None:
                self._json(HTTPStatus.NOT_FOUND, {"error": "thumbnail_unavailable"})
                return
            response = asset.download(icloud.session, version.url)
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Content-Length", str(len(response.content)))
            self.end_headers()
            self.wfile.write(response.content)

        def _original(self, icloud: object) -> None:
            asset = find_asset(icloud, self.path.split("/", 2)[2].split("?", 1)[0])
            if asset is None:
                self._json(HTTPStatus.NOT_FOUND, {"error": "not_found"})
                return
            version = asset.versions.get(AssetVersionSize.ORIGINAL)
            if version is None:
                self._json(HTTPStatus.NOT_FOUND, {"error": "original_unavailable"})
                return
            response = asset.download(icloud.session, version.url)
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(response.content)))
            self.end_headers()
            self.wfile.write(response.content)

        def log_message(self, _format: str, *_args: object) -> None:
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    ready_fd = int(os.environ["ICLOUD_ENGINE_READY_FD"])
    with os.fdopen(ready_fd, "w", encoding="utf-8", closefd=False) as ready:
        ready.write(json.dumps({"port": server.server_port}) + "\n")
        ready.flush()
    server.serve_forever()


def library(icloud: object):
    if icloud is None:
        return None
    return icloud.photos


def albums(icloud: object) -> list[dict[str, object]]:
    photo_library = library(icloud)
    if photo_library is None:
        return []
    return [{"id": name, "name": name, "mediaCount": len(album)} for name, album in photo_library.albums.items()]


def media_page(icloud: object, body: bytes) -> dict[str, object]:
    photo_library = library(icloud)
    if photo_library is None:
        return {"items": []}
    request = json.loads(body or b"{}")
    limit = min(max(int(request.get("limit", 50)), 1), 200)
    cursor = max(int(request.get("cursor") or 0), 0)
    album_id = request.get("filters", {}).get("albumId")
    album = photo_library.albums.get(album_id) if album_id else photo_library.all
    items = []
    all_assets = list(album)
    for asset in all_assets[cursor:cursor + limit]:
        media_type = "video" if str(asset.item_type).endswith("MOVIE") else "photo"
        items.append({"id": asset.id, "filename": asset.filename, "mediaType": media_type, "createdAt": asset.created.isoformat()})
    next_cursor = cursor + limit
    return {"items": items, **({"nextCursor": str(next_cursor)} if next_cursor < len(all_assets) else {})}


def find_asset(icloud: object, media_id: str):
    photo_library = library(icloud)
    if photo_library is None:
        return None
    for asset in photo_library.all:
        if asset.id == media_id:
            return asset
    return None


def auth_status(icloud: object) -> dict[str, object]:
    if icloud is None:
        return {"authenticated": False}
    apple_id = getattr(icloud, "apple_id", "")
    return {"authenticated": True, "appleId": apple_id, "displayName": apple_id}
