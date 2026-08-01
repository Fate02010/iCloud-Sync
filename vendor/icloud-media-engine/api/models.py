"""Safe loopback protocol models. No credential-bearing fields belong here."""

from dataclasses import dataclass


@dataclass(frozen=True)
class ReadyRecord:
    port: int


@dataclass(frozen=True)
class CloudMedia:
    id: str
    filename: str
    media_type: str
    created_at: str
