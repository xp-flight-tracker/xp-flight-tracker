import os
from playwright.sync_api import sync_playwright

BASE = os.environ.get("XPFT_BASE_URL", "http://127.0.0.1:8000/")
GLOBAL_AIRPORTS = ["KJFK", "EGLL", "RJTT", "YSSY", "ULLI"]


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
        page = browser.new_page()
        page.on("pageerror", lambda error: page_errors.append(str(error)))
        response = page.goto(BASE, wait_until="domcontentloaded", timeout=30000)
        assert response and response.status == 200, "XP Flight Tracker did not load"

        # Regression guards: grouped navigation stays expanded on desktop and an
        # unselected chart viewer must remain hidden (no giant blank white PDF pane).
        layout = page.evaluate("""() => ({
            sidebar: Math.round(document.querySelector("#side").getBoundingClientRect().width),
            groups: [...document.querySelectorAll("#side .navSection summary")].every(el => getComputedStyle(el).display !== "none"),
            viewerExists: !!document.querySelector("#xpftChartPdfViewer"),
            viewerHidden: !!document.querySelector("#xpftChartPdfViewer") && document.querySelector("#xpftChartPdfViewer").hidden === true,
            viewerDisplay: document.querySelector("#xpftChartPdfViewer") ? getComputedStyle(document.querySelector("#xpftChartPdfViewer")).display : null
        })""")
        assert layout["sidebar"] >= 220, f"Desktop sidebar collapsed unexpectedly: {layout}"
        assert layout["groups"], f"Grouped navigation headings are hidden: {layout}"
        assert layout["viewerExists"] and layout["viewerHidden"] and layout["viewerDisplay"] == "none", f"Empty chart viewer is missing or visible before selection: {layout}"


        # Verify the Volanta-inspired cockpit shell, dark default map and hangar entry point.
        page.locator('nav button[data-tab="map"]').click()
        page.wait_for_selector("#map.leaflet-container", timeout=15000)
        map_shell = page.evaluate("""() => ({
            grid: getComputedStyle(document.querySelector("#app")).gridTemplateColumns,
            darkLayer: [...(window.__xpftMap?._layers ? Object.values(window.__xpftMap._layers) : [])]
                .some(layer => String(layer._url || "").includes("basemaps.cartocdn.com/dark_all")),
            hud: !!document.querySelector("#activeFlightHud"),
            metrics: getComputedStyle(document.querySelector("#hudMetrics")).display
        })""")
        assert map_shell["darkLayer"], f"Dark CARTO map is not the default layer: {map_shell}"
        assert map_shell["hud"] and map_shell["metrics"] == "grid", f"Flight HUD or telemetry grid is missing: {map_shell}"

        page.locator('nav button[data-tab="fleet"]').click()
        page.wait_for_selector("#fleetList", timeout=10000)
        assert page.locator("#tab-fleet .fleetGrid").count() == 1, "Visual hangar grid is missing"


        repaired = page.evaluate("""() => {
            localStorage.setItem("xpft_local_flights_v1", JSON.stringify([{
                id: "route-repair-smoke", start: 1798000000, midair_start: true,
                dep: null, arr: null, dist_nm: 324,
                track: [[59.8, 30.26, 1200, 180], [55.97, 37.41, 900, 140]],
                landings: [{t: 1798003600, lat: 55.97, lon: 37.41, vs: 150, g: 1.1}]
            }]));
            const code = value => typeof value === "string" ? value : (value?.icao || value?.code || "");
            const nearest = typeof xpftNearestApt === "function" ? xpftNearestApt(59.8, 30.26, 35) : null;
            const repair = typeof xpftRepairSavedFlightRoutes === "function" ? xpftRepairSavedFlightRoutes() : "missing";
            const updated = JSON.parse(localStorage.getItem("xpft_local_flights_v1") || "[]").find(item => item.id === "route-repair-smoke");
            const xp = updated && typeof xpftFlightXp === "function" ? xpftFlightXp(updated) : null;
            return {dep: code(updated?.dep), arr: code(updated?.arr), xp: xp?.total, kind: xp?.kind,
                nearest: code(nearest), repair, helpers: [typeof xpftNearestApt, typeof xpftRepairSavedFlightRoutes, typeof xpftFlightXp]};
        }""")
        assert repaired.get("dep") == "ULLI", f"Mid-air start near Pulkovo was not recovered: {repaired}"
        assert repaired.get("arr") == "UUEE", f"Landing at Sheremetyevo was not recovered: {repaired}"
        assert repaired.get("kind") == "flight" and repaired.get("xp", 0) >= 300, f"ULLI-UUEE was incorrectly scored as training: {repaired}"

        friend_stats = page.evaluate("""() => {
            if (typeof window.xpftFriendCareerStats !== "function") return null;
            return window.xpftFriendCareerStats([
                {id:"friend-full",start:1798000000,dep:{icao:"ULLI"},arr:{icao:"UUEE"},dist_nm:324,airborne_s:7200,
                 landings:[{vs:150,g:1.1,score:88}]},
                {id:"friend-training",start:1798007200,dep:{icao:"ULLI"},arr:{icao:"ULLI"},dist_nm:2,airborne_s:600,landings:[]},
                {id:"friend-incomplete",start:1798010000,dep:null,arr:{icao:"UUEE"},dist_nm:324,airborne_s:3600,landings:[]}
            ]);
        }""")
        assert friend_stats and friend_stats["full"] == 1, f"Friend profile full-flight count is wrong: {friend_stats}"
        assert friend_stats["training"] == 1, f"Friend profile training count is wrong: {friend_stats}"
        assert friend_stats["xp"] == 332, f"Friend profile XP calculation is wrong: {friend_stats}"
        assert friend_stats["rank"] == "Курсант", f"Friend profile rank calculation is wrong: {friend_stats}"
        assert page.locator("#xpftFriendProfile").count() == 1, "Friend profile detail panel is missing"

        page.locator('nav button[data-tab="charts"]').click()
        page.wait_for_selector("#tab-charts .xpftChartsWorkspace", timeout=15000)
        managed = page.evaluate("""() => ({
            flag: window.__XPFT_CHARTS_MANAGED === true,
            legacyGlobal: typeof window.xpftSelectAirport !== "function",
            legacyRfd: !document.querySelector("#xpftRfdFrame, #xpftRfdIcao, #xpftRfdOpen"),
            viewerHidden: document.querySelector("#xpftChartPdfViewer")?.hidden === true
        })""")
        assert managed["flag"] and managed["legacyGlobal"] and managed["legacyRfd"], f"Legacy charts controller still active: {managed}"
        assert managed["viewerHidden"], f"PDF canvas should stay hidden before airport selection: {managed}"

        # Curated index entries must load from the same-origin JSON and expose
        # the category filters to the sole charts controller.
        search_code(page, "VTSP")
        page.wait_for_selector("#xpftAirportChartArea:not([hidden])", timeout=15000)
        page.wait_for_selector("#xpftAirportChartList [data-chart-ref]", timeout=15000)
        chart_count = page.locator("#xpftAirportChartList [data-chart-ref]").count()
        assert chart_count >= 10, f"Curated airport charts did not load from charts-index.json: {chart_count}"
        page.locator('#xpftChartFilters [data-chart-filter="sid"]').click()
        assert page.locator("#xpftAirportChartList [data-chart-ref]").count() >= 1, "SID filter returned no curated charts"
        page.locator('#xpftChartFilters [data-chart-filter="all"]').click()
        page.locator("#xpftAirportChartList [data-chart-ref]").first.click()
        page.wait_for_selector("#xpftChartPdfViewer:not([hidden])", timeout=10000)
        page.wait_for_function(
            "() => !!document.querySelector('#xpftPdfCanvas') || !!document.querySelector('#xpftChartPdfViewer .xpftPdfEmpty')",
            timeout=30000,
        )
        assert page.locator("#xpftChartOpenOriginal").is_visible(), "Selected chart source link is missing"

        for code in GLOBAL_AIRPORTS:
            search_code(page, code)

        search_code(page, "EFHK")
        page.locator("#xpftAirportResults [data-xpft-airport-index]").first.click()
        page.wait_for_selector("#xpftApproachBrief details.xpftBriefDisclosure", timeout=60000)
        assert page.locator("#xpftAirportChartList").count() == 1, "Airport chart list controller is missing"
        assert not page_errors, "Uncaught browser errors: " + " | ".join(page_errors)

        print("PASS: ULLI-UUEE route repair and full-flight XP scoring; RFD LIDO viewer, manual ICAO loading, worldwide airport search, selected-airport chart sync and collapsible briefing.")
        browser.close()


if __name__ == "__main__":
    main()
