import unittest
from datetime import datetime, timezone

from api.server import auth_status, media_page


class FakeAsset:
    def __init__(self, identifier: str) -> None:
        self.id = identifier
        self.filename = f"{identifier}.jpg"
        self.item_type = "PHOTO"
        self.created = datetime(2026, 8, 1, tzinfo=timezone.utc)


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
    photos = FakePhotos()


class AuthorizationServerContractTests(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()
