"""Open the existing Snapdeal browser profile directly on the separate Ads SSO page.

The Seller Panel and Ads use different sessions. This is intentionally an
interactive helper: it never reads credentials, enters OTPs, or changes data.
After Ads loads its CPT Ads Summary the session remains in the shared profile
for the background collector to reuse.
"""
from __future__ import annotations

import time

from app.connectors.panel_reader import URL_ADS
from app.connectors.snapdeal_keeper import PROFILE_DIR


def main() -> None:
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(str(PROFILE_DIR), headless=False, viewport={"width": 1400, "height": 900})
        try:
            page = ctx.pages[0] if ctx.pages else ctx.new_page()
            page.goto(URL_ADS, wait_until="domcontentloaded", timeout=60_000)
            page.bring_to_front()
            print("Snapdeal Ads sign-in window is open. Complete login/OTP there; this helper will save the browser session.", flush=True)
            deadline = time.time() + 15 * 60
            while time.time() < deadline:
                try:
                    if "cpt ads summary" in page.inner_text("body").lower():
                        page.wait_for_timeout(3_000)
                        print("SNAPDEAL_ADS_SIGNED_IN", flush=True)
                        return
                except Exception:
                    pass
                time.sleep(3)
            print("Timed out waiting for Snapdeal Ads sign-in.", flush=True)
        finally:
            ctx.close()


if __name__ == "__main__":
    main()
