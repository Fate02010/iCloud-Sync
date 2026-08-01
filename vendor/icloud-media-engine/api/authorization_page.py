"""Presentation-only HTML for the localhost iCloud authorization flow."""

from __future__ import annotations

from html import escape
from typing import Literal

PageState = Literal["credentials", "two_factor", "success", "error"]


def render_authorization_page(flow: str, state: PageState, message: str = "", domain: str = "com") -> bytes:
    """Render a self-contained, non-networked authorization page."""
    safe_flow = escape(flow, quote=True)
    safe_message = escape(message or default_message(state))
    state_name = "two-factor" if state == "two_factor" else state
    form = render_form(safe_flow, state, domain)
    notice_class = "notice error" if state == "error" else "notice"
    body = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>iCloud Sync — 本机安全授权</title><style>{PAGE_STYLE}</style></head>
<body><main class="page-shell"><section class="auth-card" data-state="{state_name}" aria-labelledby="page-title">
{brand_mark()}<p class="eyebrow">本机安全授权</p><h1 id="page-title">iCloud Sync</h1>
<p class="intro">登录仅在此本机页面完成，凭证不会显示在 iCloud Sync 中，也不会写入日志。</p>
<p class="{notice_class}" role="status" aria-live="polite">{safe_message}</p>{form}
<p class="security-note">此页面由 iCloud Sync 在你的电脑上提供，不是 Apple 官方网页。</p>
</section></main><script>{PAGE_SCRIPT}</script></body></html>"""
    return body.encode("utf-8")


def default_message(state: PageState) -> str:
    messages = {
        "credentials": "请输入 Apple ID 和密码以继续。",
        "two_factor": "验证码已发送到你的受信任 Apple 设备。",
        "success": "授权已完成。你可以返回 iCloud Sync。",
        "error": "无法完成授权，请检查信息后重试。",
    }
    return messages[state]


def render_form(flow: str, state: PageState, domain: str = "com") -> str:
    if state == "success":
        return '<div class="success-mark" aria-hidden="true">✓</div><p class="success-copy">iCloud Sync 将自动检测此授权结果。</p>'
    if state == "two_factor":
        return f"""<form method="post" class="auth-form"><input name="action" type="hidden" value="verify_2fa">
<input name="flow" type="hidden" value="{flow}"><label for="verification-code">验证码</label>
<input id="verification-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{{6}}" placeholder="输入 6 位验证码" required autofocus>
<button type="submit" data-submit>验证并继续</button></form>"""
    global_selected = " selected" if domain != "cn" else ""
    china_selected = " selected" if domain == "cn" else ""
    return f"""<form method="post" class="auth-form"><input name="flow" type="hidden" value="{flow}">
<label for="apple-id">Apple ID</label><input id="apple-id" name="apple_id" type="email" autocomplete="username" placeholder="name@example.com" required autofocus>
<label for="password">密码</label><div class="password-field"><input id="password" name="password" type="password" autocomplete="current-password" placeholder="输入密码" required>
<button type="button" class="password-toggle" data-password-toggle aria-label="显示密码" aria-pressed="false">显示</button></div>
<label for="domain">账号地区</label><select id="domain" name="domain"><option value="com"{global_selected}>全球（默认）</option><option value="cn"{china_selected}>中国大陆</option></select>
<button type="submit" data-submit>继续</button></form>"""


def brand_mark() -> str:
    return """<div class="brand-mark" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><path d="M14 29.5a9 9 0 1 1 4-17.05A11 11 0 0 1 38.3 18a7.5 7.5 0 0 1-1.8 14.78H15.5"/><path d="M17 31.5h14M25 25.5l6 6-6 6"/></svg></div>"""


PAGE_STYLE = """
:root { color-scheme: light; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif; color: #1d1d1f; background: #f5f5f7; }
* { box-sizing: border-box; } body { margin: 0; min-width: 320px; background: radial-gradient(circle at top, #fff 0, #f5f5f7 52%, #eceef3 100%); }
.page-shell { min-height: 100vh; display: grid; place-items: center; padding: 32px 16px; }
.auth-card { width: min(100%, 460px); padding: 36px 32px 28px; border: 1px solid rgba(0,0,0,.06); border-radius: 24px; background: rgba(255,255,255,.92); box-shadow: 0 18px 48px rgba(0,0,0,.10), 0 2px 8px rgba(0,0,0,.05); }
.brand-mark { width: 52px; height: 52px; display: grid; place-items: center; margin: 0 auto 18px; border-radius: 16px; color: #fff; background: linear-gradient(145deg, #33a8ff, #0071e3); box-shadow: 0 8px 18px rgba(0,113,227,.22); }
.brand-mark svg { width: 32px; height: 32px; stroke: currentColor; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
.eyebrow { margin: 0; color: #6e6e73; font-size: 13px; font-weight: 600; letter-spacing: .04em; text-align: center; }
h1 { margin: 5px 0 12px; color: #1d1d1f; font-size: 34px; letter-spacing: -.04em; line-height: 1.12; text-align: center; }
.intro { margin: 0 0 20px; color: #6e6e73; font-size: 15px; line-height: 1.55; text-align: center; }
.notice { min-height: 22px; margin: 0 0 20px; color: #3a3a3c; font-size: 14px; line-height: 1.5; text-align: center; }
.notice.error { padding: 10px 12px; border-radius: 10px; color: #b42318; background: #fff2f0; text-align: left; }
.auth-form { display: grid; gap: 9px; } label { margin-top: 4px; color: #3a3a3c; font-size: 13px; font-weight: 600; }
input, select { width: 100%; height: 48px; padding: 0 14px; border: 1px solid transparent; border-radius: 12px; outline: none; color: #1d1d1f; background: #f5f5f7; font: inherit; font-size: 16px; transition: border-color .15s, box-shadow .15s, background .15s; }
input::placeholder { color: #86868b; } input:focus, select:focus { border-color: #0071e3; background: #fff; box-shadow: 0 0 0 4px rgba(0,113,227,.14); }
.password-field { position: relative; } .password-field input { padding-right: 68px; }
.password-toggle { position: absolute; top: 7px; right: 7px; width: auto; height: 34px; padding: 0 10px; color: #0071e3; background: transparent; font-size: 13px; font-weight: 600; }
button { width: 100%; height: 50px; margin-top: 12px; border: 0; border-radius: 12px; color: #fff; background: #0071e3; cursor: pointer; font: inherit; font-size: 16px; font-weight: 650; transition: transform .15s, background .15s, opacity .15s; }
button:hover { background: #0077ed; } button:focus-visible { outline: 3px solid rgba(0,113,227,.35); outline-offset: 3px; } button:active { transform: scale(.985); } button:disabled { opacity: .58; cursor: wait; }
.security-note { margin: 22px 0 0; color: #86868b; font-size: 12px; line-height: 1.5; text-align: center; }
.success-mark { display: grid; width: 56px; height: 56px; margin: 6px auto 14px; place-items: center; border-radius: 50%; color: #fff; background: #34c759; font-size: 30px; font-weight: 700; }.success-copy { margin: 0; color: #3a3a3c; font-size: 15px; line-height: 1.5; text-align: center; }
@media (max-width: 480px) { .page-shell { padding: 16px; } .auth-card { padding: 30px 22px 24px; border-radius: 20px; } h1 { font-size: 30px; } }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition-duration: .01ms !important; } }
"""

PAGE_SCRIPT = """
(() => {
  const toggle = document.querySelector('[data-password-toggle]');
  const password = document.querySelector('#password');
  if (toggle && password) toggle.addEventListener('click', () => {
    const reveal = password.type === 'password'; password.type = reveal ? 'text' : 'password';
    toggle.textContent = reveal ? '隐藏' : '显示'; toggle.setAttribute('aria-label', reveal ? '隐藏密码' : '显示密码'); toggle.setAttribute('aria-pressed', String(reveal));
  });
  const form = document.querySelector('form');
  if (form) form.addEventListener('submit', () => { const submit = form.querySelector('[data-submit]'); if (submit) { submit.disabled = true; submit.textContent = '正在连接 Apple…'; } });
})();
"""
