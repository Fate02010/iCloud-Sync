import unittest

from api.authorization_page import render_authorization_page


class AuthorizationPageTests(unittest.TestCase):
    def test_credential_page_has_responsive_secure_form(self) -> None:
        page = render_authorization_page("a" * 43, "credentials").decode()

        self.assertIn('<meta name="viewport"', page)
        self.assertIn('class="auth-card"', page)
        self.assertIn('name="apple_id"', page)
        self.assertIn('name="password"', page)
        self.assertIn('type="password"', page)
        self.assertIn('data-password-toggle', page)
        self.assertIn('name="flow" type="hidden"', page)
        self.assertNotIn("127.0.0.1", page)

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


if __name__ == "__main__":
    unittest.main()
