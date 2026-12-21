"""Copyright © 2026 FENRIR LLC. All rights reserved.

Local Chromium presentation smoke test. The real portal HTML/CSS/JS is served
on loopback; provider responses are fictional and intercepted. No real
authentication, cookies, external sites or live data are used.
Run with an existing Python Playwright + Chromium installation.
"""
import functools
import http.server
import json
from pathlib import Path
import shutil
import threading
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1] / "public"


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def main():
    executable = shutil.which("chromium")
    if not executable:
        raise RuntimeError("Existing Chromium executable required")
    server = http.server.ThreadingHTTPServer(
        ("127.0.0.1", 0), functools.partial(QuietHandler, directory=ROOT)
    )
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    origin = f"http://127.0.0.1:{server.server_port}"
    cases = 0
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=executable, headless=True)
            for width, height in ((390, 844), (1280, 900)):
                context = browser.new_context(viewport={"width": width, "height": height})
                state = {"status": "signed-out", "posts": 0, "requests": [], "drop": False}

                def intercept(route):
                    request = route.request
                    if not request.url.startswith(origin + "/"):
                        route.abort()
                        return
                    path = request.url.removeprefix(origin).split("?", 1)[0]
                    if path == "/api/bifrost/front-door":
                        state["requests"].append(request.method)
                        if request.method == "POST":
                            assert json.loads(request.post_data) == {
                                "email": "fixture@example.invalid",
                                "password": "fictional-password",
                            }
                            state["posts"] += 1
                            if state["drop"]:
                                route.abort()
                                return
                            state["status"] = "mfa-pending"
                            payload = {"ok": True, "mfaPending": True}
                        else:
                            payload = {"ok": True, "state": state["status"]}
                        route.fulfill(json=payload, headers={"Cache-Control": "no-store"})
                    elif path == "/api/auth/session":
                        route.fulfill(json={"ok": True, "authenticated": False})
                    else:
                        route.continue_()

                context.route("**/*", intercept)
                page = context.new_page()
                page.goto(origin + "/command-center.html")
                form, check = page.locator("#front-door-form"), page.locator("#check-session")
                expect(form).to_be_hidden()
                expect(page.locator("#front-door-password")).to_be_disabled()
                assert state["requests"] == []
                check.click()
                expect(form).to_be_visible()
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                cases += 1
                page.locator("#front-door-email").fill("fixture@example.invalid")
                page.locator("#front-door-password").fill("fictional-password")
                page.locator("#front-door-password").press("Enter")
                expect(page.locator("#session-label")).to_have_attribute("data-state", "mfa-pending")
                expect(form).to_be_hidden()
                expect(page.locator("#front-door-password")).to_have_value("")
                expect(page.locator("#front-door-continue")).to_have_attribute("href", "/")
                assert state["posts"] == 1 and state["requests"] == ["GET", "POST", "GET"]
                assert page.evaluate("localStorage.length===0 && sessionStorage.length===0")
                cases += 1
                state["status"] = "verified"
                check.click()
                expect(page.locator("#session-label")).to_have_attribute("data-state", "verified")
                expect(form).to_be_hidden()
                assert page.locator("#account-title").inner_text().endswith("Not connected")
                cases += 1
                state["status"] = "signed-out"
                state["drop"] = True
                check.click()
                expect(form).to_be_visible()
                page.locator("#front-door-email").fill("fixture@example.invalid")
                page.locator("#front-door-password").fill("fictional-password")
                page.locator("#front-door-submit").click()
                expect(page.locator("#front-door-error")).to_contain_text("uncertain")
                expect(form).to_be_hidden()
                assert state["posts"] == 2
                cases += 1
                state["status"] = "recovery"
                check.click()
                expect(page.locator("#front-door-continue")).to_have_attribute("href", "/account-recovery")
                expect(form).to_be_hidden()
                cases += 1
                state["status"] = "disabled"
                check.click()
                expect(page.locator("#session-label")).to_have_attribute("data-state", "signed-out")
                expect(form).to_be_hidden()
                cases += 1
                context.close()
            no_js = browser.new_context(java_script_enabled=False)
            page = no_js.new_page()
            page.goto(origin + "/command-center.html")
            expect(page.locator("#front-door-form")).to_be_hidden()
            expect(page.locator("#front-door-password")).to_be_disabled()
            assert page.locator("#front-door-password").get_attribute("name") is None
            no_js.close()
            cases += 1
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
    print(f"{cases} Chromium presentation cases passed (390 px + 1280 px + no JavaScript).")


if __name__ == "__main__":
    main()
