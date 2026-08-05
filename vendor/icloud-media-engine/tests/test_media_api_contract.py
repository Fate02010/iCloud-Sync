import json
import unittest
from datetime import datetime, timezone

from api.server import media_count, media_page
from pyicloud_ipd.asset_version import AssetVersion, AssetVersionSize


class FakeAsset:
    def __init__(self, identifier: str, created: datetime) -> None:
        self.id = identifier
        self.filename = f"{identifier}.jpg"
        self.item_type = "PHOTO"
        self.created = created
        self.versions = {
            AssetVersionSize.ORIGINAL: AssetVersion(1, "https://example.invalid/private-original", "public.jpeg", "checksum"),
        }


class FakePhotos:
    def __init__(self) -> None:
        first = FakeAsset("first", datetime(2026, 8, 1, tzinfo=timezone.utc))
        second = FakeAsset("second", datetime(2026, 8, 2, tzinfo=timezone.utc))
        third = FakeAsset("third", datetime(2026, 8, 3, tzinfo=timezone.utc))
        self.all = [first, second, third]
        self.albums = {"album-1": [second, third]}


class FakeICloud:
    def __init__(self) -> None:
        self.photos = FakePhotos()


class MediaApiContractTests(unittest.TestCase):
    def test_counts_only_items_in_the_selected_album_scope(self) -> None:
        count = media_count(FakeICloud(), json.dumps({"filters": {"albumId": "album-1"}}).encode("utf-8"))

        self.assertEqual(count, {"count": 2})

    def test_accepts_an_arbitrary_numeric_cursor_with_an_album_filter(self) -> None:
        page = media_page(FakeICloud(), json.dumps({
            "cursor": "1",
            "limit": 1,
            "filters": {"albumId": "album-1"},
        }).encode("utf-8"))

        self.assertEqual([item["id"] for item in page["items"]], ["third"])

    def test_media_contract_returns_no_credentials_or_signed_urls(self) -> None:
        page = media_page(FakeICloud(), b'{"cursor":"0","limit":1,"filters":{}}')
        encoded = json.dumps(page)

        self.assertNotIn("https://", encoded)
        self.assertNotIn("token", encoded.lower())
        self.assertNotIn("cookie", encoded.lower())


if __name__ == "__main__":
    unittest.main()
