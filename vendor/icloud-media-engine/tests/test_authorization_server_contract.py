import unittest

from api.server import auth_status


class AuthorizationServerContractTests(unittest.TestCase):
    def test_failed_authorization_exposes_only_a_safe_failure_code(self) -> None:
        status = auth_status({
            "icloud": None,
            "authorization_state": "not_authenticated",
            "last_failure": "network_unavailable",
        })

        self.assertEqual(status, {"authenticated": False, "lastFailure": "network_unavailable"})


if __name__ == "__main__":
    unittest.main()
