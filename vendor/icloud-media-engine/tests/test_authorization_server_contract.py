import json
import unittest
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from api.server import MediaAssetCache, auth_status, classify_media_failure, find_asset, load_saved_session, media_page
from pyicloud_ipd.asset_version import AssetVersion
from pyicloud_ipd.asset_version import AssetVersionSize
from pyicloud_ipd.exceptions import PyiCloudConnectionErrorException


class FakeAsset:
    def __init__(self, identifier: str) -> None:
        self.id = identifier
        self.filename = f"{identifier}.jpg"
        self.item_type = "PHOTO"
        self.created = datetime(2026, 8, 1, tzinfo=timezone.utc)
        self.versions = {
            AssetVersionSize.ORIGINAL: AssetVersion(0, "https://example.invalid/original", "public.jpeg", "checksum"),
        }


class FakePhotos:
    def __init__(self) -> None:
        self.albums: dict[str, object] = {}
        self.all = self._assets()

    @staticmethod
    def _assets():
        for index in range(4):
            if index == 3:
                raise AssertionError("media_page must not enumerate the entire cloud library")
            yield FakeAsset(str(index))


class FakeICloud:
    def __init__(self) -> None:
        self.photos = FakePhotos()


class StaticPhotos:
    def __init__(self, assets: list[FakeAsset]) -> None:
        self.albums: dict[str, object] = {}
        self.all = assets


class StaticICloud:
    def __init__(self, assets: list[FakeAsset]) -> None:
        self.photos = StaticPhotos(assets)


class UnexpectedLookupICloud:
    @property
    def photos(self) -> object:
        raise AssertionError("cached thumbnail lookup must not re-enumerate iCloud media")


class AuthorizationServerContractTests(unittest.TestCase):
    def test_restores_a_saved_session_without_requesting_a_password(self) -> None:
        class RestoredICloud:
            apple_id = "user@example.com"

        with TemporaryDirectory() as directory:
            Path(directory, "session-profile.json").write_text('{"appleId":"user@example.com","domain":"cn"}', encoding="utf-8")
            passwords: list[object] = []

            def factory(domain: str, apple_id: str, password_provider, *, cookie_directory: str):
                self.assertEqual(domain, "cn")
                self.assertEqual(apple_id, "user@example.com")
                self.assertEqual(cookie_directory, directory)
                passwords.append(password_provider())
                return RestoredICloud()

            restored = load_saved_session(directory, factory)

        self.assertIsInstance(restored, RestoredICloud)
        self.assertEqual(passwords, [None])

    def test_ignores_an_invalid_saved_session_profile(self) -> None:
        with TemporaryDirectory() as directory:
            Path(directory, "session-profile.json").write_text('{"appleId":"","domain":"invalid"}', encoding="utf-8")

            restored = load_saved_session(directory, lambda *_args: self.fail("factory must not be called"))

        self.assertIsNone(restored)

    def test_does_not_crash_when_a_saved_session_has_expired(self) -> None:
        with TemporaryDirectory() as directory:
            Path(directory, "session-profile.json").write_text('{"appleId":"name@example.com","domain":"com"}', encoding="utf-8")

            def expired_session(*_args: object) -> object:
                raise RuntimeError("session expired")

            self.assertIsNone(load_saved_session(directory, expired_session))

    def test_failed_authorization_exposes_only_a_safe_failure_code(self) -> None:
        status = auth_status({
            "icloud": None,
            "authorization_state": "not_authenticated",
            "last_failure": "network_unavailable",
        })

        self.assertEqual(status, {"authenticated": False, "lastFailure": "network_unavailable"})

    def test_media_page_reads_only_the_requested_page(self) -> None:
        page = media_page(FakeICloud(), b'{"cursor":"0","limit":2,"filters":{}}')

        self.assertEqual([item["id"] for item in page["items"]], ["0", "1"])
        self.assertEqual(page["nextCursor"], "2")

    def test_media_page_includes_original_file_size(self) -> None:
        asset = FakeAsset("sized")
        asset.versions[AssetVersionSize.ORIGINAL] = AssetVersion(4096, "original", "public.jpeg", "checksum")

        page = media_page(StaticICloud([asset]), b'{"cursor":"0","limit":20,"filters":{}}')

        self.assertEqual(page["items"], [{
            "id": "sized",
            "filename": "sized.jpg",
            "mediaType": "photo",
            "createdAt": "2026-08-01T00:00:00+00:00",
            "fileSize": 4096,
        }])

    def test_media_failure_is_classified_without_exposing_upstream_message(self) -> None:
        status, code = classify_media_failure(PyiCloudConnectionErrorException("private endpoint"))

        self.assertEqual((status, code), (504, "engine_network_unavailable"))

    def test_thumbnail_lookup_reuses_the_asset_loaded_for_the_current_page(self) -> None:
        cache = MediaAssetCache()
        page = media_page(FakeICloud(), b'{"cursor":"0","limit":2,"filters":{}}', cache)

        asset = find_asset(UnexpectedLookupICloud(), page["items"][0]["id"], cache)

        self.assertEqual(asset.id, "0")

    def test_media_page_filters_by_media_type_and_created_range(self) -> None:
        first_day = datetime(2026, 8, 1, tzinfo=timezone.utc)
        assets = [
            FakeAsset("photo-before"),
            FakeAsset("video-in-range"),
            FakeAsset("photo-in-range"),
        ]
        assets[0].created = first_day
        assets[1].created = datetime(2026, 8, 2, 12, tzinfo=timezone.utc)
        assets[1].item_type = "MOVIE"
        assets[2].created = datetime(2026, 8, 2, 23, 59, 59, tzinfo=timezone.utc)

        page = media_page(StaticICloud(assets), json.dumps({
            "cursor": "0",
            "limit": 20,
            "filters": {
                "mediaType": "photo",
                "createdAfter": "2026-08-02T00:00:00.000Z",
                "createdBefore": "2026-08-02T23:59:59.999Z",
            },
        }).encode("utf-8"))

        self.assertEqual([item["id"] for item in page["items"]], ["photo-in-range"])

    def test_media_page_cursor_offsets_filtered_assets(self) -> None:
        assets = [
            FakeAsset("photo-1"),
            FakeAsset("video-1"),
            FakeAsset("photo-2"),
            FakeAsset("photo-3"),
        ]
        assets[1].item_type = "MOVIE"
        body = {"limit": 1, "filters": {"mediaType": "photo"}}

        first = media_page(StaticICloud(assets), json.dumps({**body, "cursor": "0"}).encode("utf-8"))
        second = media_page(StaticICloud(assets), json.dumps({**body, "cursor": first["nextCursor"]}).encode("utf-8"))
        third = media_page(StaticICloud(assets), json.dumps({**body, "cursor": second["nextCursor"]}).encode("utf-8"))

        self.assertEqual([item["id"] for item in first["items"]], ["photo-1"])
        self.assertEqual([item["id"] for item in second["items"]], ["photo-2"])
        self.assertEqual([item["id"] for item in third["items"]], ["photo-3"])
        self.assertNotIn("nextCursor", third)

    def test_media_page_rejects_naive_filter_timestamps(self) -> None:
        with self.assertRaisesRegex(ValueError, "invalid createdAfter"):
            media_page(
                StaticICloud([FakeAsset("photo")]),
                b'{"cursor":"0","limit":20,"filters":{"createdAfter":"2026-08-01T00:00:00"}}',
            )


if __name__ == "__main__":
    unittest.main()
