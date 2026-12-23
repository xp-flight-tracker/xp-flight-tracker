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

        page.locator('nav button[data-tab="charts"]').click()
        page.wait_for_selector("#tab-charts .xpftChartsWorkspace", timeout=15000)
        page.wait_for_selector("#xpftRfdFrame", timeout=15000)
        assert "icao=USSS" in page.locator("#xpftRfdFrame").get_attribute("src"), "RFD LIDO viewer did not initialize with USSS"
        assert page.locator("#xpftRfdOpen").is_visible(), "External RFD fallback link is missing"

        page.locator("#xpftRfdIcao").fill("KJFK")
        page.locator("#xpftRfdLoad").click()
        page.wait_for_function(
            "() => document.querySelector('#xpftRfdFrame')?.src.includes('icao=KJFK')",
            timeout=10000,
        )

        for code in GLOBAL_AIRPORTS:
            search_code(page, code)

        search_code(page, "EFHK")
        page.locator("#xpftAirportResults [data-xpft-airport-index]").first.click()
        page.wait_for_function(
            "() => document.querySelector('#xpftRfdFrame')?.src.includes('icao=EFHK')",
            timeout=10000,
        )
        page.wait_for_selector("#xpftApproachBrief details.xpftBriefDisclosure", timeout=60000)
        assert page.locator("#xpftAirportChartList").count() == 1, "Native chart library is missing"
        assert not page_errors, "Uncaught browser errors: " + " | ".join(page_errors)

        print("PASS: RFD LIDO viewer, manual ICAO loading, worldwide airport search, selected-airport chart sync and collapsible briefing.")
        browser.close()


if __name__ == "__main__":
    main()
