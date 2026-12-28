import os
from playwright.sync_api import sync_playwright

BASE = os.environ.get("XPFT_BASE_URL", "http://127.0.0.1:8000/")
GLOBAL_AIRPORTS = ["KJFK", "EGLL", "RJTT", "YSSY", "ULLI", "USSS"]


def search_code(page, code):
    field = page.locator("#xpftAirportSearch")
    field.fill(code)
    field.press("Enter")
    page.wait_for_function(
        """code => [...document.querySelectorAll('#xpftAirportResults [data-xpft-airport-index]')]
            .some(button => button.innerText.toUpperCase().includes(code))""",
        arg=code,
        timeout=60000,
    )


def main():
    page_errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        page.on("pageerror", lambda error: page_errors.append(str(error)))
        response = page.goto(BASE, wait_until="domcontentloaded", timeout=30000)
        assert response and response.status == 200, "XP Flight Tracker did not load"
        page.wait_for_selector('nav button[data-tab="charts"]', timeout=15000)

        page.locator('nav button[data-tab="charts"]').click()
        page.wait_for_function("() => document.querySelector('#tab-charts')?.classList.contains('active')", timeout=15000)
        page.wait_for_selector("#tab-charts .xpftChartsWorkspace", state="attached", timeout=15000)
        page.wait_for_selector("#xpftChartPdfViewer", state="attached", timeout=15000)

        managed = page.evaluate("""() => ({
            flag: window.__XPFT_CHARTS_MANAGED === true,
            legacyGlobal: typeof window.xpftSelectAirport !== "function",
            legacyRfd: !document.querySelector("#xpftRfdFrame, #xpftRfdIcao, #xpftRfdOpen, .xpftRfdPanel"),
            singleSearch: document.querySelectorAll("#tab-charts #xpftAirportSearch").length === 1,
            noEmbeddedThirdPartyFrame: document.querySelectorAll("#tab-charts iframe").length === 0,
            noLegacyInlineController: ![...document.scripts].some(script => /xpftFindAirport|xpftRenderCharts|xpftOpenChart/.test(script.textContent || "")),
            viewerHidden: document.querySelector("#xpftChartPdfViewer").hidden === true,
            viewerDisplay: getComputedStyle(document.querySelector("#xpftChartPdfViewer")).display
        })""")
        assert all(managed[key] for key in ["flag", "legacyGlobal", "legacyRfd", "singleSearch", "noEmbeddedThirdPartyFrame", "noLegacyInlineController"]), f"Duplicate/legacy charts UI still active: {managed}"
        assert managed["viewerHidden"] and managed["viewerDisplay"] == "none", f"PDF viewer is visible before chart selection: {managed}"

        index = page.evaluate("""async () => {
            const response = await fetch("./data/charts-index.json", {cache:"no-store"});
            if (!response.ok) throw new Error("charts-index HTTP " + response.status);
            return response.json();
        }""")
        assert index["schemaVersion"] == 1, f"Unsupported charts index schema: {index}"
        assert any(item["icao"] == "VTSP" for item in index["airports"]), "VTSP missing from curated chart index"
        omdb = next((item for item in index["airports"] if item["icao"] == "OMDB"), None)
        assert omdb and len(omdb["charts"]) >= 8, "OMDB official chart set is missing or incomplete"
        assert all(url.startswith("https://www.gcaa.gov.ae/") for url in [chart["url"] for chart in omdb["charts"]]), "OMDB chart URLs must stay on the official GCAA host"

        search_code(page, "VTSP")
        page.wait_for_selector("#xpftAirportChartArea:not([hidden])", timeout=15000)
        page.wait_for_selector("#xpftAirportChartList [data-chart-ref]", timeout=15000)
        chart_count = page.locator("#xpftAirportChartList [data-chart-ref]").count()
        assert chart_count >= 10, f"Curated airport charts did not load: {chart_count}"

        page.locator('#xpftChartFilters [data-chart-filter="sid"]').click()
        assert page.locator("#xpftAirportChartList [data-chart-ref]").count() >= 1, "SID filter returned no charts"
        page.locator('#xpftChartFilters [data-chart-filter="ground"]').click()
        assert page.locator("#xpftAirportChartList [data-chart-ref]").count() >= 1, "Taxi/ground category alias returned no charts"
        page.locator('#xpftChartFilters [data-chart-filter="all"]').click()
        page.locator("#xpftAirportChartList [data-chart-ref]").first.click()
        page.wait_for_selector("#xpftChartPdfViewer:not([hidden])", timeout=10000)
        page.wait_for_function(
            "() => !!document.querySelector('#xpftPdfCanvas') || !!document.querySelector('#xpftChartPdfViewer .xpftPdfEmpty')",
            timeout=30000,
        )
        assert not page.locator("#xpftChartOpenOriginal").count(), "Charts should remain inside the tracker, not expose an external chart link"

        for code in GLOBAL_AIRPORTS:
            search_code(page, code)

        search_code(page, "OMDB")
        page.wait_for_selector("#xpftAirportChartArea:not([hidden])", timeout=15000)
        page.wait_for_selector("#xpftAirportChartList [data-chart-ref]", timeout=15000)
        assert page.locator("#xpftAirportChartList [data-chart-ref]").count() >= 8, "OMDB chart list did not render"
        assert "проверки актуальности" in page.locator("#xpftChartSourceNote").inner_text().lower(), "OMDB cycle-review warning is missing"

        search_code(page, "EFHK")
        page.locator("#xpftAirportResults [data-xpft-airport-index]").first.click()
        page.wait_for_selector("#xpftApproachBrief details.xpftBriefDisclosure", timeout=60000)
        assert page.locator("#xpftAirportChartList").count() == 1, "Airport chart list controller is missing"
        assert not page_errors, "Uncaught browser errors: " + " | ".join(page_errors)

        landing_save = page.evaluate("""async () => {
            await new Promise((resolve, reject) => {
                if (window.XPFTLandingAnalysis) return resolve();
                const started = Date.now();
                const timer = setInterval(() => {
                    if (window.XPFTLandingAnalysis) { clearInterval(timer); resolve(); }
                    else if (Date.now() - started > 10000) { clearInterval(timer); reject(new Error("landing-analysis.js did not load")); }
                }, 50);
            });
            const key = "xpft_local_flights_v1";
            const previous = localStorage.getItem(key);
            const previousLanding = localStorage.getItem("skylog_direct_last_landing");
            try {
                const analysis = window.XPFTLandingAnalysis;
                analysis.ingest({agl:1200,vs:-450,rawVs:-470,on_ground:false},"webapi_8086");
                const id = analysis.ingest({agl:0,vs:-380,rawVs:-410,on_ground:true},"webapi_8086");
                if (!id) throw new Error("touchdown transition did not create an analysis id");
                const landing = {analysisId:id};
                const flight = {id:"ci-landing-profile-save",landings:[landing]};
                if (!xpftSaveLocalFlight(flight)) throw new Error("could not seed local flight archive");
                xpftAttachLandingProfile(landing,id,flight.id);
                await new Promise(resolve => setTimeout(resolve,3300));
                const saved = xpftLocalFlights().find(item => item.id === flight.id);
                const profile = saved && saved.landings && saved.landings[0] && saved.landings[0].profile;
                return {saved:!!profile,points:profile && profile.points.length,hasAgl:!!(profile && profile.points.some(point => point.agl === 0)),hasVs:!!(profile && profile.points.some(point => point.vs === -410))};
            } finally {
                if (previous === null) localStorage.removeItem(key);
                else localStorage.setItem(key,previous);
                if (previousLanding === null) localStorage.removeItem("skylog_direct_last_landing");
                else localStorage.setItem("skylog_direct_last_landing",previousLanding);
            }
        }""")
        assert landing_save["saved"], f"Landing profile was not saved into the Journal archive: {landing_save}"
        assert landing_save["hasAgl"] and landing_save["hasVs"], f"Saved landing profile lacks AGL/VS data: {landing_save}"

        print("PASS: charts UI, worldwide airport search, PDF.js viewer, landing AGL/VS capture and Journal persistence.")
        browser.close()


if __name__ == "__main__":
    main()
