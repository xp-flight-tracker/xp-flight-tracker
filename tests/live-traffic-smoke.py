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
        page.on("console", lambda msg: print(f"BROWSER {msg.type}: {msg.text}") if msg.type == "error" else None)
        page.on("requestfailed", lambda req: print(f"REQUEST FAILED: {req.url} · {req.failure}"))

        async def mock_vatsim(route):
            if "vatsim-data.json" in route.request.url:
                await route.fulfill(
                    status=200, content_type="application/json",
                    headers={"Access-Control-Allow-Origin": "*"},
                    body='{"pilots":[{"cid":12345,"callsign":"TEST123","name":"Smoke Test","latitude":30,"longitude":10,"altitude":12000,"groundspeed":250,"heading":90,"squawk":"1234","flight_plan":{"departure":"UUEE","arrival":"ULLI","aircraft":"B738","route":"TEST"}}],"controllers":[],"atis":[]}'
                )
            else:
                await route.fulfill(
                    status=200, content_type="application/json",
                    headers={"Access-Control-Allow-Origin": "*"}, body="[]"
                )
        await page.route("https://data.vatsim.net/**", mock_vatsim)
        await page.route("**/whazzup", lambda route: route.fulfill(
            status=200, content_type="application/json",
            headers={"Access-Control-Allow-Origin": "*"},
            body='{"clients":{"pilots":[{"id":67890,"callsign":"IVAO123","name":"IVAO Smoke","lastTrack":{"latitude":30,"longitude":10,"altitude":14000,"groundSpeed":260,"heading":180,"transponder":"4321"},"flightPlan":{"departureId":"UUEE","arrivalId":"ULLI","aircraftId":"B738"}}],"atcs":[]}}'
        ))

        await page.goto(BASE_URL, wait_until="domcontentloaded")
        await page.locator('nav button[data-tab="map"]').first.click()
        hud = page.locator("#map .xpftNetHud")
        await hud.wait_for(state="visible", timeout=15000)

        await hud.locator('button[data-mode="VATSIM"]').click()
        await page.wait_for_function(
            "() => window.XPFTLiveNetworkClient && window.XPFTLiveNetworkClient.getStatus().network === 'VATSIM'",
            timeout=10000
        )
        await page.wait_for_timeout(1500)
        vatsim_status = await page.evaluate("() => window.XPFTLiveNetworkClient.getStatus()")
        print("VATSIM STATUS:", vatsim_status)
        assert any(p.get("callsign") == "TEST123" for p in vatsim_status.get("pilots", [])), "VATSIM fixture did not reach the live client"
        await page.wait_for_function(
            "() => window.__xpftLiveNetworkLayer && window.__xpftLiveNetworkLayer.getLayers().length === 1",
            timeout=10000
        )

        await hud.locator('button[data-mode="IVAO"]').click()
        await page.wait_for_function(
            "() => window.XPFTLiveNetworkClient && window.XPFTLiveNetworkClient.getStatus().network === 'IVAO'",
            timeout=10000
        )
        await page.wait_for_timeout(1500)
        ivao_status = await page.evaluate("() => window.XPFTLiveNetworkClient.getStatus()")
        print("IVAO STATUS:", ivao_status)
        assert any(p.get("callsign") == "IVAO123" for p in ivao_status.get("pilots", [])), "IVAO fixture did not reach the live client"
        await page.wait_for_function(
            "() => window.__xpftLiveNetworkLayer && window.__xpftLiveNetworkLayer.getLayers().length === 1",
            timeout=10000
        )

        await hud.locator('button[data-mode="OFFLINE"]').click()
        await page.wait_for_function(
            "() => window.XPFTLiveNetworkClient && window.XPFTLiveNetworkClient.getStatus().network === 'OFFLINE'",
            timeout=10000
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
