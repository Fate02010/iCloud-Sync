"""Token-gated localhost API for the embedded engine."""

from __future__ import annotations

import json
import os
import secrets
from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime, timezone
from itertools import islice
from pathlib import Path
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import BoundedSemaphore, Lock
from urllib.parse import parse_qs, unquote_to_bytes, urlparse
from typing import Callable, NoReturn

from requests import HTTPError, RequestException
from pyicloud_ipd.base import PyiCloudService
from pyicloud_ipd.asset_version import AssetVersionSize
from pyicloud_ipd.exceptions import (
    PyiCloudConnectionErrorException,
    PyiCloudException,
    PyiCloudServiceUnavailableException,
)

from api.authorization_errors import classify_authorization_error
from api.authorization_page import PageState, render_authorization_page
from api.network_mode import configure_requests_session, network_mode_from_environment
from api.thumbnail_worker_pool import (
    ThumbnailWorkerFailure,
    ThumbnailWorkerPool,
    ThumbnailWorkerTimeout,
    ThumbnailWorkerUnavailable,
)

MAX_MEDIA_ASSET_CACHE_ENTRIES = 600
MAX_CONCURRENT_THUMBNAIL_REQUESTS = 2
SESSION_PROFILE_FILE = "session-profile.json"


class EmbeddedEngineHTTPServer(ThreadingHTTPServer):
    daemon_threads = True


class ThumbnailRequestGate:
    """Bounds work that can block on the remote iCloud media service."""

    def __init__(self, capacity: int = MAX_CONCURRENT_THUMBNAIL_REQUESTS) -> None:
        self._slots = BoundedSemaphore(capacity)

    def try_acquire(self) -> bool:
        return self._slots.acquire(blocking=False)

    def release(self) -> None:
        self._slots.release()


class MediaAssetCache:
    """Keeps metadata from recently listed media so preview requests avoid re-listing iCloud."""

    def __init__(self, capacity: int = MAX_MEDIA_ASSET_CACHE_ENTRIES) -> None:
        self._capacity = capacity
        self._assets: OrderedDict[str, object] = OrderedDict()
        self._lock = Lock()

    def get(self, media_id: str) -> object | None:
        with self._lock:
            asset = self._assets.get(media_id)
            if asset is not None:
                self._assets.move_to_end(media_id)
            return asset

    def put(self, asset: object) -> None:
        media_id = getattr(asset, "id", None)
        if not isinstance(media_id, str):
            return
        with self._lock:
            self._assets[media_id] = asset
            self._assets.move_to_end(media_id)
            while len(self._assets) > self._capacity:
                self._assets.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._assets.clear()


@dataclass(frozen=True)
class ThumbnailVersionDescriptor:
    url: str
    expected_size: int


@dataclass(frozen=True)
class ThumbnailDescriptor:
    media_id: str
    thumbnail_256: ThumbnailVersionDescriptor | None
    thumbnail_512: ThumbnailVersionDescriptor | None

    def version_for(self, requested_size: int) -> ThumbnailVersionDescriptor | None:
        if requested_size == 256:
            return self.thumbnail_256
        if requested_size == 512:
            return self.thumbnail_512
        return None


class ThumbnailDescriptorCache:
    """Keeps only signed preview metadata captured while listing a page."""

    def __init__(self, capacity: int = MAX_MEDIA_ASSET_CACHE_ENTRIES) -> None:
        self._capacity = capacity
        self._descriptors: OrderedDict[str, ThumbnailDescriptor] = OrderedDict()
        self._lock = Lock()

    def get(self, media_id: str) -> ThumbnailDescriptor | None:
        with self._lock:
            descriptor = self._descriptors.get(media_id)
            if descriptor is not None:
                self._descriptors.move_to_end(media_id)
            return descriptor

    def put(self, asset: object) -> None:
        descriptor = thumbnail_descriptor_for_asset(asset)
        if descriptor is None:
            return
        with self._lock:
            self._descriptors[descriptor.media_id] = descriptor
            self._descriptors.move_to_end(descriptor.media_id)
            while len(self._descriptors) > self._capacity:
                self._descriptors.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._descriptors.clear()


def thumbnail_descriptor_for_asset(asset: object) -> ThumbnailDescriptor | None:
    media_id = getattr(asset, "id", None)
    if not isinstance(media_id, str) or not media_id:
        return None
    thumbnail_versions = getattr(asset, "thumbnail_versions", None)
    versions = thumbnail_versions if isinstance(thumbnail_versions, dict) else getattr(asset, "versions", {})
    if not isinstance(versions, dict):
        return None
    return ThumbnailDescriptor(
        media_id=media_id,
        thumbnail_256=thumbnail_version_descriptor(select_thumbnail_version(versions, 256)),
        thumbnail_512=thumbnail_version_descriptor(select_thumbnail_version(versions, 512)),
    )


def thumbnail_version_descriptor(version: object | None) -> ThumbnailVersionDescriptor | None:
    url = getattr(version, "url", None)
    expected_size = getattr(version, "size", 1)
    if not isinstance(url, str) or not url or not isinstance(expected_size, int):
        return None
    return ThumbnailVersionDescriptor(url=url, expected_size=max(expected_size, 1))


def decode_media_id(encoded_media_id: str) -> str | None:
    """Decode a URI path component without applying form-style plus decoding."""
    if not encoded_media_id or len(encoded_media_id) > 512:
        return None
    for index, character in enumerate(encoded_media_id):
        if character != "%":
            continue
        if index + 2 >= len(encoded_media_id) or any(value not in "0123456789abcdefABCDEF" for value in encoded_media_id[index + 1:index + 3]):
            return None
    try:
        media_id = unquote_to_bytes(encoded_media_id).decode("utf-8")
    except UnicodeDecodeError:
        return None
    if not media_id or len(media_id) > 512 or any(ord(character) < 32 for character in media_id):
        return None
    return media_id


def cached_thumbnail_version(
    descriptor_cache: ThumbnailDescriptorCache,
    encoded_media_id: str,
    requested_size: int,
) -> tuple[ThumbnailVersionDescriptor | None, str | None]:
    media_id = decode_media_id(encoded_media_id)
    if media_id is None:
        return None, "thumbnail_invalid_request"
    descriptor = descriptor_cache.get(media_id)
    if descriptor is None:
        return None, "thumbnail_metadata_missing"
    version = descriptor.version_for(requested_size)
    if version is None:
        return None, "thumbnail_unavailable"
    return version, None


def load_saved_session(
    data_directory: str | None,
    factory: Callable[[str, str, Callable[[], str | None], str], object] = PyiCloudService,
) -> object | None:
    """Restore a valid session without ever supplying a password."""
    if not data_directory:
        return None
    profile_path = Path(data_directory, SESSION_PROFILE_FILE)
    try:
        profile = json.loads(profile_path.read_text(encoding="utf-8"))
        apple_id = profile.get("appleId")
        domain = profile.get("domain")
        if not isinstance(apple_id, str) or not apple_id or domain not in {"com", "cn"}:
            return None
        icloud = factory(domain, apple_id, lambda: None, cookie_directory=data_directory)
        session = getattr(icloud, "session", None)
        if session is not None:
            configure_requests_session(session, network_mode_from_environment(os.environ))
        return icloud
    except Exception:
        return None


def save_session_profile(data_directory: str | None, apple_id: str, domain: str) -> None:
    if not data_directory or not apple_id or domain not in {"com", "cn"}:
        return
    profile_path = Path(data_directory, SESSION_PROFILE_FILE)
    profile_path.write_text(json.dumps({"appleId": apple_id, "domain": domain}), encoding="utf-8")
    os.chmod(profile_path, 0o600)


def clear_saved_session(data_directory: str | None, icloud: object | None) -> None:
    if not data_directory:
        return
    apple_id = getattr(icloud, "apple_id", "")
    file_names = [SESSION_PROFILE_FILE]
    if isinstance(apple_id, str) and apple_id:
        sanitized = "".join(character for character in apple_id if character.isalnum() or character == "_")
        file_names.extend([sanitized, f"{sanitized}.session"])
    for name in file_names:
        try:
            Path(data_directory, name).unlink()
        except FileNotFoundError:
            continue


def is_jpeg(content: bytes) -> bool:
    return len(content) >= 3 and content[:3] == b"\xff\xd8\xff"


def select_thumbnail_version(versions: dict[object, object], requested_size: int) -> object | None:
    candidates = (
        (versions.get(AssetVersionSize.THUMB), versions.get(AssetVersionSize.MEDIUM))
        if requested_size == 256
        else (versions.get(AssetVersionSize.MEDIUM), versions.get(AssetVersionSize.THUMB))
        if requested_size == 512
        else ()
    )
    for candidate in candidates:
        if candidate is not None and getattr(candidate, "type", "public.jpeg") in {"public.jpeg", "public.png"}:
            return candidate
    return None


def requested_thumbnail_size(path: str) -> int | None:
    value = parse_qs(urlparse(path).query).get("size", [""])[0]
    return int(value) if value in {"256", "512"} else None


def classify_thumbnail_failure(error: Exception) -> tuple[HTTPStatus, str]:
    if isinstance(error, PyiCloudConnectionErrorException):
        return HTTPStatus.GATEWAY_TIMEOUT, "thumbnail_network_unavailable"
    if isinstance(error, PyiCloudServiceUnavailableException):
        return HTTPStatus.SERVICE_UNAVAILABLE, "thumbnail_service_unavailable"
    if isinstance(error, HTTPError) and error.response is not None:
        category = "4xx" if 400 <= error.response.status_code < 500 else "5xx"
        return HTTPStatus.BAD_GATEWAY, f"thumbnail_upstream_http_{category}"
    if isinstance(error, RequestException):
        return HTTPStatus.GATEWAY_TIMEOUT, "thumbnail_upstream_request_failed"
    if isinstance(error, PyiCloudException):
        return HTTPStatus.BAD_GATEWAY, "thumbnail_unavailable"
    return HTTPStatus.BAD_GATEWAY, "thumbnail_unavailable"


def classify_media_failure(error: Exception) -> tuple[HTTPStatus, str]:
    """Convert upstream media failures into a stable, non-sensitive contract."""
    if isinstance(error, PyiCloudConnectionErrorException):
        return HTTPStatus.GATEWAY_TIMEOUT, "engine_network_unavailable"
    if isinstance(error, PyiCloudServiceUnavailableException):
        return HTTPStatus.SERVICE_UNAVAILABLE, "engine_service_unavailable"
    if isinstance(error, HTTPError) and error.response is not None:
        if error.response.status_code == HTTPStatus.TOO_MANY_REQUESTS:
            return HTTPStatus.TOO_MANY_REQUESTS, "engine_throttled"
        return HTTPStatus.BAD_GATEWAY, "engine_media_unavailable"
    if isinstance(error, RequestException):
        return HTTPStatus.GATEWAY_TIMEOUT, "engine_network_unavailable"
    if isinstance(error, PyiCloudException):
        return HTTPStatus.BAD_GATEWAY, "engine_media_unavailable"
    return HTTPStatus.BAD_GATEWAY, "engine_request_failed"


def original_file_size(asset: object) -> int:
    versions = getattr(asset, "versions", {})
    version = versions.get(AssetVersionSize.ORIGINAL) if isinstance(versions, dict) else None
    size = getattr(version, "size", 0)
    return size if isinstance(size, int) and size >= 0 else 0


def serve(token: str) -> NoReturn:
    data_directory = os.environ.get("ICLOUD_ENGINE_DATA_DIR")
    network_mode = network_mode_from_environment(os.environ)
    restored_icloud = load_saved_session(data_directory)
    state: dict[str, object] = {
        "icloud": restored_icloud,
        "authorization_state": "authenticated" if restored_icloud is not None else "not_authenticated",
        "browser_flow": None,
        "selected_domain": getattr(restored_icloud, "domain", "com"),
        "last_failure": None,
        "media_assets": MediaAssetCache(),
        "thumbnail_descriptors": ThumbnailDescriptorCache(),
        "thumbnail_gate": ThumbnailRequestGate(),
        "thumbnail_pool": ThumbnailWorkerPool(network_mode) if restored_icloud is not None else None,
    }

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            if parsed.path == "/authorization" and self._valid_browser_flow(parsed):
                self._authorization_page()
                return
            if not self._authorized():
                return
            if self.path == "/albums":
                self._json(HTTPStatus.OK, albums(state["icloud"]))
                return
            if self.path == "/auth/status":
                self._json(HTTPStatus.OK, auth_status(state))
                return
            if self.path.startswith("/thumbnail/"):
                self._thumbnail(state["icloud"])
                return
            if self.path.startswith("/download/"):
                self._original(state["icloud"])
                return
            self._json(HTTPStatus.NOT_FOUND, {"error": "not_found"})

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            if parsed.path == "/authorization" and self._valid_browser_flow(parsed):
                self._handle_browser_authorization()
                return
            if not self._authorized():
                return
            if self.path == "/media":
                try:
                    page = media_page(
                        state["icloud"],
                        self._body(),
                        state["media_assets"],
                        state["thumbnail_descriptors"],
                    )
                except ValueError:
                    self._json(HTTPStatus.BAD_REQUEST, {"error": "invalid_media_filter"})
                    return
                except Exception as error:
                    status, code = classify_media_failure(error)
                    self._json(status, {"error": code})
                    return
                self._json(HTTPStatus.OK, page)
                return
            if self.path == "/media/count":
                try:
                    count = media_count(state["icloud"], self._body())
                except ValueError:
                    self._json(HTTPStatus.BAD_REQUEST, {"error": "invalid_media_filter"})
                    return
                except Exception as error:
                    status, code = classify_media_failure(error)
                    self._json(status, {"error": code})
                    return
                self._json(HTTPStatus.OK, count)
                return
            if self.path == "/authorize":
                flow = secrets.token_urlsafe(32)
                state["browser_flow"] = flow
                self._json(HTTPStatus.OK, {"authorizationUrl": f"http://127.0.0.1:{server.server_port}/authorization?flow={flow}"})
                return
            if self.path == "/auth/logout":
                self._close_thumbnail_pool()
                clear_saved_session(data_directory, state.get("icloud"))
                state["icloud"] = None
                state["authorization_state"] = "not_authenticated"
                state["last_failure"] = None
                state["media_assets"].clear()
                state["thumbnail_descriptors"].clear()
                self.send_response(HTTPStatus.NO_CONTENT)
                self.end_headers()
                return
            self._json(HTTPStatus.NOT_FOUND, {"error": "not_found"})

        def _authorized(self) -> bool:
            if self.headers.get("Authorization") == f"Bearer {token}":
                return True
            self.send_response(HTTPStatus.UNAUTHORIZED)
            self.end_headers()
            return False

        def _valid_browser_flow(self, parsed: object) -> bool:
            query = parse_qs(getattr(parsed, "query", ""))
            flow = query.get("flow", [""])[0]
            expected = state.get("browser_flow")
            return isinstance(expected, str) and secrets.compare_digest(flow, expected)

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

        def _handle_browser_authorization(self) -> None:
            fields = parse_qs(self._body().decode("utf-8"))
            action = fields.get("action", [""])[0]
            if action == "verify_2fa":
                self._verify_2fa(fields.get("code", [""])[0])
                return
            self._submit_credentials(fields)

        def _submit_credentials(self, fields: dict[str, list[str]]) -> None:
            apple_id = fields.get("apple_id", [""])[0]
            password = fields.get("password", [""])[0]
            domain = fields.get("domain", ["com"])[0]
            if not apple_id or not password:
                self._authorization_page("credentials", "请输入 Apple ID 和密码。", domain)
                return
            if domain not in {"com", "cn"}:
                self._authorization_page("credentials", "请选择有效的账号地区。")
                return
            state["selected_domain"] = domain
            state["last_failure"] = None
            try:
                cookie_directory = data_directory
                if cookie_directory:
                    Path(cookie_directory).mkdir(mode=0o700, parents=True, exist_ok=True)
                icloud = PyiCloudService(domain, apple_id, lambda: password, cookie_directory=cookie_directory)
                configure_requests_session(getattr(icloud, "session"), network_mode)
                state["icloud"] = icloud
                state["media_assets"].clear()
                state["thumbnail_descriptors"].clear()
                if icloud.requires_2fa:
                    icloud.trigger_push_notification()
                    state["authorization_state"] = "waiting_2fa"
                    self._authorization_page("two_factor", "验证码已发送到你的受信任 Apple 设备。")
                    return
                if icloud.requires_2sa:
                    state["icloud"] = None
                    state["authorization_state"] = "not_authenticated"
                    state["last_failure"] = "legacy_two_step"
                    self._authorization_page("error", "该 Apple ID 使用不受支持的旧版两步验证，请改用支持双重认证的账号。")
                    return
                state["authorization_state"] = "authenticated"
                state["last_failure"] = None
                save_session_profile(cookie_directory, apple_id, domain)
                self._start_thumbnail_pool()
                self._authorization_page("success")
            except Exception as error:
                state["icloud"] = None
                state["authorization_state"] = "not_authenticated"
                failure = classify_authorization_error(error)
                state["last_failure"] = failure.code
                self._authorization_page("error", failure.message, domain)

        def _verify_2fa(self, code: str) -> None:
            icloud = state.get("icloud")
            if state.get("authorization_state") != "waiting_2fa" or icloud is None:
                self._authorization_page("error", "授权已过期，请重新输入 Apple ID 和密码。")
                return
            if not code.isdigit() or len(code) != 6:
                self._authorization_page("two_factor", "请输入 6 位验证码。")
                return
            try:
                if not icloud.validate_2fa_code(code):
                    self._authorization_page("two_factor", "验证码无效，请重新输入。")
                    return
                state["authorization_state"] = "authenticated"
                domain = state.get("selected_domain")
                save_session_profile(data_directory, getattr(icloud, "apple_id", ""), domain if isinstance(domain, str) else "com")
                self._start_thumbnail_pool()
                self._authorization_page("success")
            except Exception:
                self._authorization_page("two_factor", "暂时无法验证该验证码，请稍后重试。")

        def _authorization_page(self, page_state: PageState = "credentials", message: str = "", domain: str | None = None) -> None:
            flow = state.get("browser_flow")
            if not isinstance(flow, str):
                self._json(HTTPStatus.FORBIDDEN, {"error": "authorization_not_started"})
                return
            selected_domain = domain or state.get("selected_domain", "com")
            body = render_authorization_page(flow, page_state, message, selected_domain if selected_domain in {"com", "cn"} else "com")
            self._html(HTTPStatus.OK, body)

        def _html(self, status: HTTPStatus, body: bytes) -> None:
            self.send_response(status)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _thumbnail(self, icloud: object) -> None:
            requested_size = requested_thumbnail_size(self.path)
            if requested_size is None:
                self._json(HTTPStatus.BAD_REQUEST, {"error": "invalid_thumbnail_size"})
                return
            parsed = urlparse(self.path)
            encoded_media_id = parsed.path.removeprefix("/thumbnail/")
            descriptor_cache = state.get("thumbnail_descriptors")
            if not isinstance(descriptor_cache, ThumbnailDescriptorCache):
                self._json(HTTPStatus.SERVICE_UNAVAILABLE, {"error": "thumbnail_unavailable"})
                return
            version, error = cached_thumbnail_version(descriptor_cache, encoded_media_id, requested_size)
            if error is not None:
                status = HTTPStatus.CONFLICT if error == "thumbnail_metadata_missing" else HTTPStatus.BAD_REQUEST if error == "thumbnail_invalid_request" else HTTPStatus.NOT_FOUND
                self._json(status, {"error": error})
                return
            thumbnail_gate = state["thumbnail_gate"]
            if not isinstance(thumbnail_gate, ThumbnailRequestGate) or not thumbnail_gate.try_acquire():
                self._json(HTTPStatus.SERVICE_UNAVAILABLE, {"error": "thumbnail_busy"})
                return
            thumbnail_pool = state.get("thumbnail_pool")
            if not isinstance(thumbnail_pool, ThumbnailWorkerPool):
                thumbnail_gate.release()
                self._json(HTTPStatus.SERVICE_UNAVAILABLE, {"error": "thumbnail_session_unavailable"})
                return
            try:
                content = thumbnail_pool.download(version.url, version.expected_size)
            except ThumbnailWorkerTimeout:
                self._json(HTTPStatus.GATEWAY_TIMEOUT, {"error": "thumbnail_network_unavailable"})
                return
            except ThumbnailWorkerFailure as error:
                status = HTTPStatus.SERVICE_UNAVAILABLE if error.code == "thumbnail_session_unavailable" else HTTPStatus.BAD_GATEWAY
                self._json(status, {"error": error.code})
                return
            except ThumbnailWorkerUnavailable:
                self._json(HTTPStatus.SERVICE_UNAVAILABLE, {"error": "thumbnail_unavailable"})
                return
            finally:
                thumbnail_gate.release()
            if not is_jpeg(content):
                self._json(HTTPStatus.BAD_GATEWAY, {"error": "thumbnail_invalid"})
                return
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

        def _original(self, icloud: object) -> None:
            encoded_media_id = self.path.split("/", 2)[2].split("?", 1)[0]
            media_id = decode_media_id(encoded_media_id)
            if media_id is None:
                self._json(HTTPStatus.BAD_REQUEST, {"error": "engine_request_failed"})
                return
            asset = find_asset(icloud, media_id, state["media_assets"])
            if asset is None:
                self._json(HTTPStatus.NOT_FOUND, {"error": "not_found"})
                return
            version = asset.versions.get(AssetVersionSize.ORIGINAL)
            if version is None:
                self._json(HTTPStatus.NOT_FOUND, {"error": "original_unavailable"})
                return
            try:
                response = asset.download(icloud.session, version.url)
                response.raise_for_status()
            except Exception as error:
                status, code = classify_media_failure(error)
                self._json(status, {"error": code})
                return
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/octet-stream")
            size = original_file_size(asset)
            if size:
                self.send_header("Content-Length", str(size))
            self.end_headers()
            for chunk in response.iter_content(chunk_size=64 * 1024):
                if chunk:
                    self.wfile.write(chunk)

        def _start_thumbnail_pool(self) -> None:
            self._close_thumbnail_pool()
            state["thumbnail_pool"] = ThumbnailWorkerPool(network_mode)

        def _close_thumbnail_pool(self) -> None:
            pool = state.get("thumbnail_pool")
            if isinstance(pool, ThumbnailWorkerPool):
                pool.close()
            state["thumbnail_pool"] = None

        def log_message(self, _format: str, *_args: object) -> None:
            return

    server = EmbeddedEngineHTTPServer(("127.0.0.1", 0), Handler)
    ready_fd = int(os.environ["ICLOUD_ENGINE_READY_FD"])
    with os.fdopen(ready_fd, "w", encoding="utf-8", closefd=False) as ready:
        ready.write(json.dumps({"port": server.server_port}) + "\n")
        ready.flush()
    try:
        server.serve_forever()
    finally:
        pool = state.get("thumbnail_pool")
        if isinstance(pool, ThumbnailWorkerPool):
            pool.close()
        server.server_close()


def library(icloud: object):
    if icloud is None:
        return None
    return icloud.photos


def albums(icloud: object) -> list[dict[str, object]]:
    photo_library = library(icloud)
    if photo_library is None:
        return []
    return [{"id": name, "name": name, "mediaCount": len(album)} for name, album in photo_library.albums.items()]


def media_page(
    icloud: object,
    body: bytes,
    asset_cache: MediaAssetCache | None = None,
    thumbnail_cache: ThumbnailDescriptorCache | None = None,
) -> dict[str, object]:
    photo_library = library(icloud)
    if photo_library is None:
        return {"items": []}
    request = parse_media_request(body)
    limit = request["limit"]
    cursor = request["cursor"]
    filters = request["filters"]
    album_id = filters.get("albumId")
    album = photo_library.albums.get(album_id) if album_id else photo_library.all
    if album is None:
        return {"items": []}
    assets = list(islice(filter(lambda asset: matches_media_filters(asset, filters), album), cursor, cursor + limit + 1))
    has_more = len(assets) > limit
    items = []
    for asset in assets[:limit]:
        if asset_cache is not None:
            asset_cache.put(asset)
        if thumbnail_cache is not None:
            thumbnail_cache.put(asset)
        media_type = media_type_for_asset(asset)
        items.append({"id": asset.id, "filename": asset.filename, "mediaType": media_type, "createdAt": asset.created.isoformat(), "fileSize": original_file_size(asset)})
    next_cursor = cursor + limit
    return {"items": items, **({"nextCursor": str(next_cursor)} if has_more else {})}


def media_count(icloud: object, body: bytes) -> dict[str, int]:
    photo_library = library(icloud)
    if photo_library is None:
        return {"count": 0}
    filters = parse_media_count_request(body)
    album_id = filters.get("albumId")
    album = photo_library.albums.get(album_id) if album_id else photo_library.all
    if album is None:
        return {"count": 0}
    return {"count": sum(1 for asset in album if matches_media_filters(asset, filters))}


def parse_media_request(body: bytes) -> dict[str, object]:
    try:
        request = json.loads(body or b"{}")
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        raise ValueError("invalid media request") from error
    if not isinstance(request, dict):
        raise ValueError("invalid media request")
    try:
        limit = min(max(int(request.get("limit", 50)), 1), 200)
        cursor = max(int(request.get("cursor") or 0), 0)
    except (TypeError, ValueError) as error:
        raise ValueError("invalid media page") from error
    filters = request.get("filters", {})
    if not isinstance(filters, dict):
        raise ValueError("invalid media filters")
    validate_media_filters(filters)
    return {"limit": limit, "cursor": cursor, "filters": filters}


def parse_media_count_request(body: bytes) -> dict[str, object]:
    try:
        request = json.loads(body or b"{}")
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        raise ValueError("invalid media count request") from error
    if not isinstance(request, dict):
        raise ValueError("invalid media count request")
    filters = request.get("filters", {})
    if not isinstance(filters, dict):
        raise ValueError("invalid media filters")
    validate_media_filters(filters)
    return filters


def validate_media_filters(filters: dict[str, object]) -> None:
    if filters.get("albumId") is not None and not isinstance(filters["albumId"], str):
        raise ValueError("invalid albumId")
    media_type = filters.get("mediaType")
    if media_type is not None and media_type not in {"photo", "video"}:
        raise ValueError("invalid mediaType")
    created_after = parse_filter_timestamp(filters.get("createdAfter"), "createdAfter")
    created_before = parse_filter_timestamp(filters.get("createdBefore"), "createdBefore")
    if created_after is not None and created_before is not None and created_after > created_before:
        raise ValueError("invalid media date range")


def parse_filter_timestamp(value: object, field_name: str) -> datetime | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError(f"invalid {field_name}")
    try:
        timestamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError(f"invalid {field_name}") from error
    if timestamp.tzinfo is None:
        raise ValueError(f"invalid {field_name}")
    return timestamp.astimezone(timezone.utc)


def media_type_for_asset(asset: object) -> str:
    return "video" if str(getattr(asset, "item_type", "")).endswith("MOVIE") else "photo"


def matches_media_filters(asset: object, filters: dict[str, object]) -> bool:
    media_type = filters.get("mediaType")
    if media_type is not None and media_type_for_asset(asset) != media_type:
        return False
    created_after = parse_filter_timestamp(filters.get("createdAfter"), "createdAfter")
    created_before = parse_filter_timestamp(filters.get("createdBefore"), "createdBefore")
    if created_after is None and created_before is None:
        return True
    created = getattr(asset, "created", None)
    if not isinstance(created, datetime) or created.tzinfo is None:
        return False
    created_at = created.astimezone(timezone.utc)
    return (created_after is None or created_at >= created_after) and (created_before is None or created_at <= created_before)


def find_asset(icloud: object, media_id: str, asset_cache: MediaAssetCache | None = None):
    if asset_cache is not None:
        cached = asset_cache.get(media_id)
        if cached is not None:
            return cached
    photo_library = library(icloud)
    if photo_library is None:
        return None
    for asset in photo_library.all:
        if asset.id == media_id:
            if asset_cache is not None:
                asset_cache.put(asset)
            return asset
    return None


def auth_status(state: dict[str, object]) -> dict[str, object]:
    icloud = state.get("icloud")
    if state.get("authorization_state") != "authenticated" or icloud is None:
        failure = state.get("last_failure")
        return {"authenticated": False, **({"lastFailure": failure} if isinstance(failure, str) else {})}
    apple_id = getattr(icloud, "apple_id", "")
    return {"authenticated": True, "appleId": apple_id, "displayName": apple_id}
