import unittest

import requests

from api.network_mode import configure_requests_session, network_mode_from_environment


class NetworkModeTests(unittest.TestCase):
    def test_direct_mode_disables_environment_proxies(self) -> None:
        session = requests.Session()

        configure_requests_session(session, "direct")

        self.assertFalse(session.trust_env)

    def test_system_mode_uses_environment_proxies(self) -> None:
        session = requests.Session()

        configure_requests_session(session, "system")

        self.assertTrue(session.trust_env)

    def test_missing_or_invalid_mode_defaults_to_direct(self) -> None:
        self.assertEqual(network_mode_from_environment({}), "direct")
        self.assertEqual(network_mode_from_environment({"ICLOUD_ENGINE_NETWORK_MODE": "invalid"}), "direct")


if __name__ == "__main__":
    unittest.main()
