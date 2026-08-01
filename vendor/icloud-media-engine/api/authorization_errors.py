"""Safe, user-facing classification for Apple authorization failures."""

from __future__ import annotations

from dataclasses import dataclass

from pyicloud_ipd.exceptions import (
    PyiCloud2SARequiredException,
    PyiCloudConnectionErrorException,
    PyiCloudConnectionException,
    PyiCloudFailedLoginException,
    PyiCloudServiceNotActivatedException,
    PyiCloudServiceUnavailableException,
)


@dataclass(frozen=True)
class AuthorizationFailure:
    code: str
    message: str


def classify_authorization_error(error: Exception) -> AuthorizationFailure:
    """Return a stable failure without exposing Apple response details."""
    if isinstance(error, PyiCloudFailedLoginException):
        return AuthorizationFailure("credentials_rejected", "Apple 未接受本次登录。请确认 Apple ID、密码及账户安全状态后重试。")
    if isinstance(error, PyiCloudConnectionErrorException):
        return AuthorizationFailure("network_unavailable", "无法连接 Apple 服务。请检查网络、VPN 或代理设置后重试。")
    if isinstance(error, PyiCloudServiceUnavailableException):
        return AuthorizationFailure("service_unavailable", "Apple iCloud 服务暂时不可用，请稍后重试。")
    if isinstance(error, PyiCloudConnectionException):
        return AuthorizationFailure("region_mismatch", "所选 iCloud 服务区域与此账户不一致。请切换账号地区后重试。")
    if isinstance(error, PyiCloudServiceNotActivatedException):
        return AuthorizationFailure("icloud_not_activated", "此 Apple ID 尚未启用所需的 iCloud 服务。")
    if isinstance(error, PyiCloud2SARequiredException):
        return AuthorizationFailure("legacy_two_step", "此账户使用旧版两步验证，暂不受支持。")
    return AuthorizationFailure("authorization_failed", "Apple 暂未接受本次授权请求，请稍后重试。")
