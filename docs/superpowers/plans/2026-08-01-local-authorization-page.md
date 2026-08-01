# Local Authorization Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the embedded engine's plain browser form with a responsive Apple-style local authorization page for credentials, 2FA, errors, progress, and success.

**Architecture:** Extract pure HTML rendering into `vendor/icloud-media-engine/api/authorization_page.py`; the existing token-gated `server.py` keeps ownership of flow validation and Apple authentication, then selects the renderer's credential, 2FA, processing, error, or success state. The renderer has no dependency on Electron resources and uses only local CSS and a tiny DOM script for password visibility and duplicate-submit prevention.

**Tech Stack:** Python 3.11+, stdlib HTML/CSS/JavaScript, existing PyInstaller packaging, Vitest, Python unittest.

## Global Constraints

- The page only listens on `127.0.0.1`; media APIs remain protected by the main-process Bearer token.
- Passwords, 2FA codes, Cookie values, Apple ID values and complete authorization URLs must not be logged, sent through Electron IPC, or persisted in SQLite.
- The page identifies itself as iCloud Sync's local authorization service and must not imitate an Apple-owned page.
- No external CSS, fonts, images, scripts or network request may be used by the browser page.
- All user-facing copy is Simplified Chinese, matching the currently selected product UI language.

---

### Task 1: Build a pure local authorization-page renderer

**Files:**
- Create: `vendor/icloud-media-engine/api/authorization_page.py`
- Create: `vendor/icloud-media-engine/tests/test_authorization_page.py`

**Interfaces:**
- Produces: `render_authorization_page(flow: str, state: Literal['credentials', 'two_factor', 'success', 'error'], message: str = '') -> bytes`
- Consumes: only standard-library `html.escape`; it must not import `PyiCloudService`, read environment variables, or log.
- Guarantees: output is a complete UTF-8 HTML document containing `<meta name="viewport">`, an accessible `<main>`, and exactly one form for `credentials` and `two_factor` states.

- [ ] **Step 1: Write the failing renderer tests**

```python
from api.authorization_page import render_authorization_page

def test_credential_page_has_responsive_secure_form():
    page = render_authorization_page('a' * 43, 'credentials').decode()
    assert '<meta name="viewport"' in page
    assert 'class="auth-card"' in page
    assert 'name="apple_id"' in page
    assert 'name="password"' in page
    assert 'type="password"' in page
    assert 'data-password-toggle' in page
    assert 'name="flow" type="hidden"' in page
    assert '127.0.0.1' not in page

def test_two_factor_page_has_six_digit_autocomplete_input():
    page = render_authorization_page('a' * 43, 'two_factor', '验证码已发送。').decode()
    assert 'name="code"' in page
    assert 'autocomplete="one-time-code"' in page
    assert 'maxlength="6"' in page
    assert '验证码已发送。' in page

def test_message_and_flow_are_html_escaped():
    page = render_authorization_page('<flow>', 'error', '<script>alert(1)</script>').decode()
    assert '<script>' not in page
    assert '&lt;script&gt;' in page
    assert 'value="&lt;flow&gt;"' in page
```

- [ ] **Step 2: Run the tests and verify they fail**

Run: `PYTHONPATH=vendor/icloud-media-engine python3 -m unittest vendor/icloud-media-engine/tests/test_authorization_page.py -v`

Expected: FAIL with `ModuleNotFoundError: No module named 'api.authorization_page'`.

- [ ] **Step 3: Implement the renderer**

```python
PageState = Literal['credentials', 'two_factor', 'success', 'error']

def render_authorization_page(flow: str, state: PageState, message: str = '') -> bytes:
    safe_flow = escape(flow, quote=True)
    safe_message = escape(message or default_message(state))
    form = render_form(safe_flow, state)
    return f'<!doctype html><html lang="zh-CN">...{form}...</html>'.encode('utf-8')
```

Include inline CSS that implements the 460px card, 24px radius, neutral background, blue full-width button, input focus/error states, an 16px mobile gutter, `prefers-reduced-motion`, and dark-text contrast. Include a small inline script that toggles the password input type and prevents the form from being submitted twice.

- [ ] **Step 4: Run the renderer tests and verify they pass**

Run: `PYTHONPATH=vendor/icloud-media-engine python3 -m unittest vendor/icloud-media-engine/tests/test_authorization_page.py -v`

Expected: PASS with 3 tests.

- [ ] **Step 5: Commit the isolated renderer**

```bash
git add vendor/icloud-media-engine/api/authorization_page.py vendor/icloud-media-engine/tests/test_authorization_page.py
git commit -m "feat: style local authorization page"
```

### Task 2: Integrate the renderer with the protected authorization flow

**Files:**
- Modify: `vendor/icloud-media-engine/api/server.py:21-175`
- Modify: `vendor/icloud-media-engine/tests/test_authorization_page.py`

**Interfaces:**
- Consumes: `render_authorization_page(flow, state, message)` from Task 1.
- Produces: all valid `/authorization?flow=<nonce>` requests render a styled page; invalid flow requests retain `401` behavior.
- Retains: `POST /authorize` only accepts Bearer authentication; `/auth/status` returns authenticated only after Apple credential and required 2FA completion.

- [ ] **Step 1: Write a failing route contract test**

```python
def test_renderer_state_maps_to_posted_field_names():
    credentials = render_authorization_page('a' * 43, 'credentials').decode()
    two_factor = render_authorization_page('a' * 43, 'two_factor').decode()
    assert 'name="action" type="hidden" value="verify_2fa"' not in credentials
    assert 'name="action" type="hidden" value="verify_2fa"' in two_factor
    assert 'data-state="credentials"' in credentials
    assert 'data-state="two-factor"' in two_factor
```

- [ ] **Step 2: Run the renderer test and verify it fails**

Run: `PYTHONPATH=vendor/icloud-media-engine python3 -m unittest vendor/icloud-media-engine/tests/test_authorization_page.py -v`

Expected: FAIL because the current renderer does not expose state markers.

- [ ] **Step 3: Replace inline HTML in `server.py`**

```python
from api.authorization_page import render_authorization_page

def _authorization_page(self, state: PageState = 'credentials', message: str = '') -> None:
    flow = state_store.get('browser_flow')
    if not isinstance(flow, str):
        self._json(HTTPStatus.FORBIDDEN, {'error': 'authorization_not_started'})
        return
    body = render_authorization_page(flow, state, message)
    self._html(HTTPStatus.OK, body)
```

Map initial and retry credential screens to `credentials`; invalid credentials and unsupported legacy 2SA to `error`; 2FA prompt and retry to `two_factor`; completed authorization to `success`. Preserve the exact existing endpoint paths, flow validation, `PyiCloudService` calls, and generic error handling.

- [ ] **Step 4: Run the test and source syntax check**

Run: `PYTHONPATH=vendor/icloud-media-engine python3 -m unittest vendor/icloud-media-engine/tests/test_authorization_page.py -v && python3 -m py_compile vendor/icloud-media-engine/api/server.py vendor/icloud-media-engine/api/authorization_page.py`

Expected: PASS with 4 tests and no compiler output.

- [ ] **Step 5: Commit the server integration**

```bash
git add vendor/icloud-media-engine/api/server.py vendor/icloud-media-engine/tests/test_authorization_page.py
git commit -m "feat: render authorization states locally"
```

### Task 3: Verify packaging and the existing automatic-completion path

**Files:**
- Modify: `tests/unit/modules/embedded-engine-client.spec.ts` only if the authorization URL contract changes.
- Modify: `tests/unit/components/login-form.spec.ts` only if the automatic polling UI contract changes.

**Interfaces:**
- Consumes: the existing `LoopbackEmbeddedEngineClient.authorize()` URL validation and `LoginForm` two-second polling behavior.
- Produces: a final macOS arm64 application whose embedded binary exposes the styled local form and returns its existing authorization URL.

- [ ] **Step 1: Write any required failing regression test before changing a TypeScript contract**

```ts
test('accepts a nonce-protected local authorization URL', async () => {
  const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    authorizationUrl: 'http://127.0.0.1:43001/authorization?flow=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  }), { status: 200 }))
  const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)
  await expect(client.authorize()).resolves.toMatchObject({ authorizationUrl: expect.stringContaining('flow=') })
})
```

- [ ] **Step 2: Run the focused regressions**

Run: `pnpm test tests/unit/modules/embedded-engine-client.spec.ts tests/unit/components/login-form.spec.ts`

Expected: PASS; if a test fails, make the smallest contract-preserving implementation adjustment before proceeding.

- [ ] **Step 3: Run full validation and package**

Run: `pnpm test && pnpm typecheck && pnpm lint && pnpm build && node scripts/verify-icloud-media-engine.mjs --resources 'out/mac-arm64/iCloud Sync.app/Contents/Resources'`

Expected: all Vitest suites pass; typecheck and eslint have exit code 0; macOS arm64 application bundle contains the embedded media engine.

- [ ] **Step 4: Perform no-credential local browser smoke test**

Run the packaged engine with a throwaway loopback token, call `POST /authorize` with that token, and open the returned URL without a Bearer header.

Expected: HTTP 200 with `class="auth-card"`, `data-state="credentials"`, no remote URL, and no request to Apple.

- [ ] **Step 5: Commit any test-only follow-up**

```bash
git add tests/unit/modules/embedded-engine-client.spec.ts tests/unit/components/login-form.spec.ts
git commit -m "test: cover styled local authorization flow"
```
