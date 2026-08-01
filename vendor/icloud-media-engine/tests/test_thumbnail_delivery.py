import unittest
from unittest.mock import Mock

from api.server import is_jpeg, select_thumbnail_version
from pyicloud_ipd.asset_version import AssetVersionSize
from pyicloud_ipd.services.photos import download_asset


class ThumbnailDeliveryTests(unittest.TestCase):
    def test_download_asset_uses_bounded_connection_and_read_timeouts(self) -> None:
        session = Mock()
        expected_response = Mock()
        session.get.return_value = expected_response

        result = download_asset(session, "https://example.invalid/thumbnail.jpg")

        self.assertIs(result, expected_response)
        session.get.assert_called_once_with(
            "https://example.invalid/thumbnail.jpg",
            headers={"Range": "bytes=0-"},
            stream=True,
            timeout=(10, 30),
        )

    def test_rejects_non_jpeg_thumbnail_content(self) -> None:
        self.assertTrue(is_jpeg(bytes.fromhex("ffd8ffe000104a46494600")))
        self.assertFalse(is_jpeg(b"<html>service unavailable</html>"))

    def test_uses_the_small_thumbnail_rendition_for_a_256_pixel_request(self) -> None:
        versions = {
            AssetVersionSize.THUMB: "small-preview",
            AssetVersionSize.MEDIUM: "medium-preview",
        }

        self.assertEqual(select_thumbnail_version(versions, 256), "small-preview")


if __name__ == "__main__":
    unittest.main()
