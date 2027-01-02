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
        # A visible error panel is NOT a successful PDF preview. Require a rendered,
        # non-zero canvas so this smoke test cannot pass while charts are still broken.
        page.wait_for_selector("#xpftPdfCanvas", state="visible", timeout=60000)
        canvas_size = page.locator("#xpftPdfCanvas").evaluate(
            "(canvas) => ({width: canvas.width, height: canvas.height})"
        )
        assert canvas_size["width"] > 0 and canvas_size["height"] > 0, (
            f"PDF.js created an empty canvas: {canvas_size}"
        )
        assert not page.locator("#xpftChartPdfViewer .xpftPdfError").count(), (
            "PDF viewer displayed an error instead of rendering the selected chart"
        )
        assert not page.locator("#xpftChartOpenOriginal").count(), "Charts should remain inside the tracker, not expose an external chart link"

        for code in GLOBAL_AIRPORTS:
            search_code(page, code)

        search_code(page, "EFHK")
        page.locator("#xpftAirportResults [data-xpft-airport-index]").first.click()
        page.wait_for_selector("#xpftApproachBrief details.xpftBriefDisclosure", timeout=60000)
        assert page.locator("#xpftAirportChartList").count() == 1, "Airport chart list controller is missing"
        assert not page_errors, "Uncaught browser errors: " + " | ".join(page_errors)

        print("PASS: single charts controller, curated index, airport search, filters, embedded PDF.js viewer, worldwide search and eAIP selection.")
        browser.close()


if __name__ == "__main__":
    main()
