"""Controlled proxy policy for outbound iCloud HTTP sessions."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Literal

NetworkMode = Literal["direct", "system"]
NETWORK_MODE_ENV = "ICLOUD_ENGINE_NETWORK_MODE"


def network_mode_from_environment(environ: Mapping[str, str]) -> NetworkMode:
    return "system" if environ.get(NETWORK_MODE_ENV) == "system" else "direct"


def configure_requests_session(session: object, mode: NetworkMode) -> None:
    """Select whether Requests may inherit host and environment proxy settings."""
    setattr(session, "trust_env", mode == "system")
