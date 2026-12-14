import asyncio
from pathlib import Path
import re

from playwright.async_api import async_playwright


async def main() -> None:
    root = Path(__file__).resolve().parents[1]
    svg = (root / "assets" / "telecel-logo.svg").read_text(encoding="utf-8")
    svg = re.sub(r"<svg\b", '<svg width="1080" height="800"', svg, count=1)
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(headless=True)
        page = await browser.new_page(viewport={"width": 1080, "height": 800}, device_scale_factor=2)
        await page.set_content(f'<body style="margin:0;background:#fff">{svg}</body>')
        await page.locator("svg").screenshot(path=str(root / "assets" / "telecel-logo.jpg"), type="jpeg", quality=94)
        await page.set_content(f'<html style="background:transparent"><body style="margin:0;background:transparent">{svg}</body></html>')
        await page.locator("svg").screenshot(path=str(root / "assets" / "telecel-logo.png"), type="png", omit_background=True)
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
