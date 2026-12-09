import asyncio
from pathlib import Path

from playwright.async_api import async_playwright


async def main() -> None:
    root = Path(__file__).resolve().parents[1]
    svg = (root / "telecel-logo.svg").read_text(encoding="utf-8")
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(headless=True)
        page = await browser.new_page(viewport={"width": 1080, "height": 800}, device_scale_factor=2)
        await page.set_content(f'<body style="margin:0;background:#fff"><div style="width:1080px;height:800px;display:grid;place-items:center">{svg}</div></body>')
        await page.locator("svg").screenshot(path=str(root / "telecel-logo.jpg"), type="jpeg", quality=94)
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
