import unittest
from multiprocessing import get_all_start_methods, get_context
from time import sleep
from unittest.mock import Mock

from requests import HTTPError

from api.server import (
    EmbeddedEngineHTTPServer,
    ThumbnailDescriptorCache,
    ThumbnailRequestGate,
    cached_thumbnail_version,
    classify_thumbnail_failure,
    classify_media_failure,
    decode_media_id,
    is_jpeg,
    select_thumbnail_version,
)
from pyicloud_ipd.asset_version import AssetVersion
from pyicloud_ipd.exceptions import PyiCloudConnectionErrorException, PyiCloudServiceUnavailableException
from pyicloud_ipd.asset_version import AssetVersionSize
from pyicloud_ipd.services.photos import PhotoAsset, download_asset
from api.thumbnail_worker_pool import ThumbnailWorkerPool, ThumbnailWorkerTimeout, _download


def slow_then_success_worker(connection, _data_directory: str) -> None:
    while True:
        message = connection.recv()
        if message.get("operation") == "close":
            return
        if message.get("url") == "slow":
            sleep(10)
            continue
        connection.send({"ok": True, "content": bytes.fromhex("ffd8ffe000104a46494600")})


class ThumbnailDeliveryTests(unittest.TestCase):
    def test_decodes_percent_encoded_media_id_without_treating_plus_as_space(self) -> None:
        self.assertEqual(decode_media_id("A%2FB%2BC"), "A/B+C")

    def test_rejects_malformed_percent_encoded_media_id(self) -> None:
        self.assertIsNone(decode_media_id("A%2"))

    def test_media_listing_cache_keeps_thumbnail_descriptor_for_encoded_media_id(self) -> None:
        asset = Mock()
        asset.id = "A/B+C"
        asset.thumbnail_versions = {
            AssetVersionSize.THUMB: AssetVersion(64, "https://example.invalid/thumb", "public.jpeg", "thumb"),
        }
        cache = ThumbnailDescriptorCache()

        cache.put(asset)

        descriptor = cache.get("A/B+C")
        self.assertIsNotNone(descriptor)
        version = descriptor.version_for(256)
        self.assertIsNotNone(version)
        self.assertEqual(version.url, "https://example.invalid/thumb")

    def test_lookup_uses_cached_thumbnail_metadata_after_decoding_the_media_id(self) -> None:
        asset = Mock()
        asset.id = "A/B+C"
        asset.thumbnail_versions = {
            AssetVersionSize.THUMB: AssetVersion(64, "https://example.invalid/thumb", "public.jpeg", "thumb"),
        }
        cache = ThumbnailDescriptorCache()
        cache.put(asset)

        version, error = cached_thumbnail_version(cache, "A%2FB%2BC", 256)

        self.assertIsNone(error)
        self.assertIsNotNone(version)
        self.assertEqual(version.url, "https://example.invalid/thumb")

    def test_lookup_returns_metadata_missing_without_scanning_the_cloud_library(self) -> None:
        version, error = cached_thumbnail_version(ThumbnailDescriptorCache(), "A%2FB%2BC", 256)

        self.assertIsNone(version)
        self.assertEqual(error, "thumbnail_metadata_missing")

    def test_replaces_a_timed_out_worker_before_accepting_the_next_thumbnail(self) -> None:
        if "fork" not in get_all_start_methods():
            self.skipTest("requires a fork-capable local process test")
        pool = ThumbnailWorkerPool(
            "/tmp/unused-session",
            capacity=1,
            total_timeout_seconds=0.05,
            process_context=get_context("fork"),
            worker_target=slow_then_success_worker,
        )
        try:
            with self.assertRaises(ThumbnailWorkerTimeout):
                pool.download("slow", 1)

            self.assertEqual(pool.download("fast", 1), bytes.fromhex("ffd8ffe000104a46494600"))
        finally:
            pool.close()

    def test_classifies_an_expired_signed_thumbnail_url_without_exposing_it(self) -> None:
        session = Mock()
        response = Mock(status_code=403)
        session.get.side_effect = HTTPError(response=response)
        result = _download(session, "https://example.invalid/private", 1)

        self.assertEqual(result, {"ok": False, "code": "thumbnail_url_expired"})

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

    def test_uses_an_image_preview_instead_of_a_video_stream(self) -> None:
        versions = {
            AssetVersionSize.THUMB: AssetVersion(1, "video-preview", "com.apple.quicktime-movie", "video"),
            AssetVersionSize.MEDIUM: AssetVersion(1, "jpeg-preview", "public.jpeg", "jpeg"),
        }

        version = select_thumbnail_version(versions, 256)

        self.assertIsNotNone(version)
        self.assertEqual(version.url, "jpeg-preview")

    def test_rejects_a_video_stream_when_no_image_preview_is_available(self) -> None:
        versions = {
            AssetVersionSize.THUMB: AssetVersion(1, "video-preview", "com.apple.quicktime-movie", "video"),
        }

        self.assertIsNone(select_thumbnail_version(versions, 256))

    def test_video_assets_expose_jpeg_versions_for_preview_only(self) -> None:
        master_record = {
            "fields": {
                "itemType": {"value": "com.apple.quicktime-movie"},
                "resJPEGThumbRes": {"value": {"size": 1, "downloadURL": "thumb", "fileChecksum": "thumb"}},
                "resJPEGThumbFileType": {"value": "public.jpeg"},
                "resJPEGMedRes": {"value": {"size": 2, "downloadURL": "medium", "fileChecksum": "medium"}},
                "resJPEGMedFileType": {"value": "public.jpeg"},
            },
        }
        asset = PhotoAsset(master_record, {"fields": {}})

        versions = asset.thumbnail_versions

        self.assertEqual(versions[AssetVersionSize.THUMB].url, "thumb")
        self.assertEqual(versions[AssetVersionSize.MEDIUM].url, "medium")

    def test_limits_unfinished_thumbnail_requests(self) -> None:
        gate = ThumbnailRequestGate(capacity=1)

        self.assertTrue(gate.try_acquire())
        self.assertFalse(gate.try_acquire())
        gate.release()
        self.assertTrue(gate.try_acquire())

    def test_engine_workers_do_not_keep_process_shutdown_waiting(self) -> None:
        self.assertTrue(EmbeddedEngineHTTPServer.daemon_threads)

    def test_classifies_connection_failures_without_exposing_upstream_details(self) -> None:
        status, code = classify_thumbnail_failure(PyiCloudConnectionErrorException("private upstream detail"))

        self.assertEqual(status, 504)
        self.assertEqual(code, "thumbnail_network_unavailable")

    def test_classifies_iCloud_service_unavailability_with_a_safe_code(self) -> None:
        status, code = classify_thumbnail_failure(PyiCloudServiceUnavailableException("private upstream detail"))

        self.assertEqual(status, 503)
        self.assertEqual(code, "thumbnail_service_unavailable")

    def test_classifies_media_throttling_with_a_safe_code(self) -> None:
        response = Mock(status_code=429)
        error = HTTPError(response=response)

        status, code = classify_media_failure(error)

        self.assertEqual(status, 429)
        self.assertEqual(code, "engine_throttled")

if __name__ == "__main__":
    unittest.main()
