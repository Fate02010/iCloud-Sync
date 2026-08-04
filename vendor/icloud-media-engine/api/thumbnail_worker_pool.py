"""Process-isolated thumbnail downloads with enforceable wall-clock timeouts."""

from __future__ import annotations

from multiprocessing import get_context
from multiprocessing.connection import Connection
from multiprocessing.context import BaseContext
from multiprocessing.process import BaseProcess
from time import monotonic
from typing import Callable

from requests import HTTPError, RequestException

from api.network_mode import NetworkMode, configure_requests_session

MAX_THUMBNAIL_BYTES = 8 * 1024 * 1024
THUMBNAIL_CONNECT_TIMEOUT_SECONDS = 5
THUMBNAIL_READ_TIMEOUT_SECONDS = 5


class ThumbnailWorkerTimeout(Exception):
    """The worker exceeded the total thumbnail deadline."""


class ThumbnailWorkerUnavailable(Exception):
    """The worker ended before it produced a result."""


class ThumbnailWorkerFailure(Exception):
    """The worker rejected the upstream thumbnail response."""

    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


def thumbnail_worker(connection: Connection, network_mode: NetworkMode) -> None:
    """Fetch jobs in a child process so a blocked TLS read can be terminated."""
    from requests import Session

    session = Session()
    configure_requests_session(session, network_mode)

    while True:
        try:
            message = connection.recv()
        except (EOFError, OSError):
            return
        if message.get("operation") == "close":
            return
        url = message.get("url")
        expected_size = message.get("expected_size")
        if not isinstance(url, str) or not isinstance(expected_size, int):
            _send_result(connection, {"ok": False, "code": "thumbnail_invalid"})
            continue
        _send_result(connection, _download(session, url, expected_size))


def _download(session: object, url: str, expected_size: int) -> dict[str, object]:
    response = None
    try:
        response = getattr(session, "get")(
            url,
            headers={"Range": "bytes=0-"},
            stream=True,
            timeout=(THUMBNAIL_CONNECT_TIMEOUT_SECONDS, THUMBNAIL_READ_TIMEOUT_SECONDS),
        )
        response.raise_for_status()
        declared_size = response.headers.get("Content-Length")
        if declared_size is not None and int(declared_size) > MAX_THUMBNAIL_BYTES:
            return {"ok": False, "code": "thumbnail_too_large"}
        content = bytearray()
        for chunk in response.iter_content(chunk_size=16 * 1024):
            if chunk:
                content.extend(chunk)
            if len(content) > MAX_THUMBNAIL_BYTES:
                return {"ok": False, "code": "thumbnail_too_large"}
        if len(content) < 3 or content[:3] != b"\xff\xd8\xff":
            return {"ok": False, "code": "thumbnail_invalid"}
        return {"ok": True, "content": bytes(content), "expected_size": expected_size}
    except HTTPError as error:
        status_code = getattr(error.response, "status_code", None)
        if status_code in {401, 403}:
            return {"ok": False, "code": "thumbnail_url_expired"}
        if status_code == 429:
            return {"ok": False, "code": "thumbnail_throttled"}
        return {"ok": False, "code": "thumbnail_network_unavailable"}
    except (RequestException, OSError, ValueError):
        return {"ok": False, "code": "thumbnail_network_unavailable"}
    finally:
        if response is not None:
            response.close()


def _send_result(connection: Connection, result: dict[str, object]) -> None:
    try:
        connection.send(result)
    except (BrokenPipeError, EOFError, OSError):
        return


WorkerTarget = Callable[[Connection, str], None]


class ThumbnailWorkerPool:
    """A bounded pool that replaces a process whenever its total deadline expires."""

    def __init__(
        self,
        network_mode: NetworkMode,
        capacity: int = 2,
        total_timeout_seconds: float = 18,
        process_context: BaseContext | None = None,
        worker_target: WorkerTarget = thumbnail_worker,
    ) -> None:
        self._network_mode = network_mode
        self._capacity = capacity
        self._total_timeout_seconds = total_timeout_seconds
        self._context = process_context or get_context("spawn")
        self._worker_target = worker_target
        self._slots: list[tuple[Connection, BaseProcess] | None] = [None] * capacity
        self._available: list[int] = list(range(capacity))
        for index in range(capacity):
            self._replace_worker(index)

    def download(self, url: str, expected_size: int) -> bytes:
        index = self._take_slot()
        connection, process = self._ensure_worker(index)
        try:
            connection.send({"operation": "download", "url": url, "expected_size": expected_size})
            if not connection.poll(self._total_timeout_seconds):
                self._replace_worker(index)
                raise ThumbnailWorkerTimeout()
            result = connection.recv()
            if not isinstance(result, dict):
                self._replace_worker(index)
                raise ThumbnailWorkerUnavailable()
            if result.get("ok") is not True:
                raise ThumbnailWorkerFailure(str(result.get("code", "thumbnail_unavailable")))
            content = result.get("content")
            if not isinstance(content, bytes):
                raise ThumbnailWorkerUnavailable()
            return content
        except (BrokenPipeError, EOFError, OSError):
            self._replace_worker(index)
            raise ThumbnailWorkerUnavailable() from None
        finally:
            self._release_slot(index)

    def close(self) -> None:
        for index in range(self._capacity):
            self._stop_worker(index)
        self._available.clear()

    def _take_slot(self) -> int:
        if not self._available:
            raise ThumbnailWorkerUnavailable()
        return self._available.pop()

    def _release_slot(self, index: int) -> None:
        if index not in self._available:
            self._available.append(index)

    def _ensure_worker(self, index: int) -> tuple[Connection, BaseProcess]:
        worker = self._slots[index]
        if worker is None or not worker[1].is_alive():
            self._replace_worker(index)
            worker = self._slots[index]
        if worker is None:
            raise ThumbnailWorkerUnavailable()
        return worker

    def _replace_worker(self, index: int) -> None:
        self._stop_worker(index)
        parent, child = self._context.Pipe()
        process = self._context.Process(target=self._worker_target, args=(child, self._network_mode), daemon=True)
        process.start()
        child.close()
        self._slots[index] = (parent, process)

    def _stop_worker(self, index: int) -> None:
        worker = self._slots[index]
        self._slots[index] = None
        if worker is None:
            return
        connection, process = worker
        try:
            if process.is_alive():
                connection.send({"operation": "close"})
                process.join(timeout=0.1)
            if process.is_alive():
                process.terminate()
                process.join(timeout=0.5)
        finally:
            connection.close()
