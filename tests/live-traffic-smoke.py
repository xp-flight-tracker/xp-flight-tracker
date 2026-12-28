import asyncio
import os
from playwright.async_api import async_playwright

BASE_URL = os.environ.get("XPFT_BASE_URL", "http://127.0.0.1:8000/")

async def main():
    page_errors = []
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page(viewport={"width": 1440, "height": 900})
        page.on("pageerror", lambda error: page_errors.append(str(error)))

        await page.route("**/vatsim-data.json", lambda route: route.fulfill(
            status=200, content_type="application/json",
            body='{"pilots":[],"controllers":[],"atis":[]}'
        ))
        await page.route("**/transceivers-data.json", lambda route: route.fulfill(
            status=200, content_type="application/json", body="[]"
        ))
        await page.route("**/whazzup", lambda route: route.fulfill(
            status=200, content_type="application/json",
            body='{"clients":{"pilots":[],"atcs":[]}}'
        ))

        await page.goto(BASE_URL, wait_until="domcontentloaded")
        await page.locator('nav button[data-tab="map"]').first.click()
        hud = page.locator("#map .xpftNetHud")
        await hud.wait_for(state="visible", timeout=15000)

        for mode in ("VATSIM", "IVAO", "OFFLINE"):
            await hud.locator(f'button[data-mode="{mode}"]').click()
            await page.wait_for_function(
                "(mode) => window.XPFTLiveNetworkClient && "
                "window.XPFTLiveNetworkClient.getStatus().network === mode",
                arg=mode, timeout=10000
            )

        assert await hud.locator('button[data-mode="VATSIM"]').is_visible()
        assert await hud.locator('button[data-mode="IVAO"]').is_visible()
        assert await hud.locator('button[data-mode="OFFLINE"]').is_visible()
        assert await hud.locator("#xpftTrafficEnabled").count() == 1
        assert await page.locator("#map .leaflet-control-layers-toggle").inner_text() == "▤"
        assert await page.locator("#side nav").evaluate("(el) => getComputedStyle(el).overflowY") in ("auto", "scroll")
        assert await page.locator("#hudAircraftPhoto").evaluate("(el) => !!el.onerror")

        if page_errors:
            raise AssertionError("Uncaught browser errors: " + " | ".join(page_errors))
        print("PASS: map traffic HUD visible; VATSIM/IVAO/Offline switch; one presence toggle; layer icon; sidebar scroll; aircraft fallback handler; no uncaught JS errors.")
        await browser.close()

asyncio.run(main())
