import unittest
from pathlib import Path

from api.authorization_page import render_authorization_page
from api.authorization_errors import classify_authorization_error
from pyicloud_ipd.exceptions import (
    PyiCloudConnectionErrorException,
    PyiCloudConnectionException,
    PyiCloudFailedLoginException,
    PyiCloudServiceUnavailableException,
)


class AuthorizationPageTests(unittest.TestCase):
    def test_credential_page_has_responsive_secure_form(self) -> None:
        page = render_authorization_page("a" * 43, "credentials").decode()

        self.assertIn('<meta name="viewport"', page)
        self.assertIn('class="auth-card"', page)
        self.assertIn('name="apple_id"', page)
        self.assertIn('name="password"', page)
        self.assertIn('type="password"', page)
        self.assertIn('data-password-toggle', page)
        self.assertIn('name="domain"', page)
        self.assertIn('value="com" selected', page)
        self.assertIn('value="cn"', page)
        self.assertIn('name="flow" type="hidden"', page)
        self.assertNotIn("127.0.0.1", page)

    def test_credential_page_keeps_the_selected_icloud_region(self) -> None:
        page = render_authorization_page("a" * 43, "credentials", domain="cn").decode()

        self.assertIn('value="cn" selected', page)
        self.assertNotIn('value="com" selected', page)

    def test_two_factor_page_has_six_digit_autocomplete_input(self) -> None:
        page = render_authorization_page("a" * 43, "two_factor", "验证码已发送。").decode()

        self.assertIn('name="code"', page)
        self.assertIn('autocomplete="one-time-code"', page)
        self.assertIn('maxlength="6"', page)
        self.assertIn("验证码已发送。", page)

    def test_message_and_flow_are_html_escaped(self) -> None:
        page = render_authorization_page("<flow>", "error", "<script>alert(1)</script>").decode()

        self.assertNotIn("<script>alert(1)</script>", page)
        self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", page)
        self.assertIn('value="&lt;flow&gt;"', page)

    def test_server_delegates_browser_markup_to_the_page_renderer(self) -> None:
        server_source = Path("vendor/icloud-media-engine/api/server.py").read_text(encoding="utf-8")

        self.assertIn("from api.authorization_page import", server_source)
        self.assertIn("render_authorization_page(flow, page_state, message, selected_domain", server_source)
        self.assertNotIn('<form method=\\"post\\">', server_source)

    def test_authentication_failures_are_safe_and_actionable(self) -> None:
        self.assertEqual(classify_authorization_error(PyiCloudFailedLoginException()).code, "credentials_rejected")
        self.assertEqual(classify_authorization_error(PyiCloudConnectionErrorException()).code, "network_unavailable")
        self.assertEqual(classify_authorization_error(PyiCloudServiceUnavailableException()).code, "service_unavailable")
        self.assertEqual(classify_authorization_error(PyiCloudConnectionException()).code, "region_mismatch")


if __name__ == "__main__":
    unittest.main()
