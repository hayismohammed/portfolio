#!/usr/bin/env node
const { chromium } = require("playwright");

const base = process.env.SITE_BASE || "http://127.0.0.1:4173";
const paths = [
  "/", "/portfolio/", "/portfolio/about/", "/portfolio/ads/", "/portfolio/sites/",
  "/portfolio/copy/", "/portfolio/guides/", "/portfolio/guides/hermex-hermes-windows/",
  "/portfolio/samples/voiceover-course/", "/portfolio/samples/cosmetics-store/",
  "/portfolio/samples/clinic/", "/portfolio/samples/restaurant/",
  "/portfolio/samples/salla-coffee/", "/portfolio/samples/serum-landing/",
  "/portfolio/samples/product-copy/", "/portfolio/samples/short-ad/",
  "/portfolio/samples/naxos-ad/",
];
const widths = [320, 380, 390, 768, 1440];

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  const localLinks = new Set();
  const localImages = new Set();
  let accessibilitySequence = [];
  let checks = 0;

  for (const path of paths) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      const failed = [];
      const consoleErrors = [];
      const onFailed = request => {
        if (request.url().startsWith(base) && request.resourceType() !== "media") failed.push(request.url());
      };
      const onConsole = message => {
        if (message.type() === "error") consoleErrors.push(message.text());
      };
      page.on("requestfailed", onFailed);
      page.on("console", onConsole);
      const response = await page.goto(base + path, { waitUntil: "networkidle", timeout: 30000 });
      if (!response || response.status() !== 200) errors.push(`${path} @${width}: HTTP ${response && response.status()}`);

      const result = await page.evaluate(() => {
        const ids = [...document.querySelectorAll("[id]")].map(node => node.id);
        const visible = node => {
          const style = getComputedStyle(node);
          return !node.hidden && style.display !== "none" && style.visibility !== "hidden";
        };
        const interactiveName = node => (
          node.getAttribute("aria-label") || node.getAttribute("title") ||
          [...(node.labels || [])].map(label => label.textContent).join(" ") ||
          node.textContent || node.value || ""
        ).trim();
        const headings = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].map(node => Number(node.tagName[1]));
        return {
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          mainCount: document.querySelectorAll("main").length,
          h1Count: document.querySelectorAll("h1").length,
          duplicateIds: ids.filter((id, index) => ids.indexOf(id) !== index),
          unnamed: [...document.querySelectorAll("a,button,input,select,textarea")]
            .filter(node => visible(node) && !interactiveName(node))
            .map(node => node.outerHTML.slice(0, 160)),
          imagesWithoutAlt: [...document.images].filter(image => !image.hasAttribute("alt")).length,
          headingJump: headings.some((level, index) => index > 0 && level > headings[index - 1] + 1),
          canonical: document.querySelector('link[rel="canonical"]')?.href || "",
          robots: document.querySelector('meta[name="robots"]')?.content || "",
          links: [...document.querySelectorAll("a[href]")].map(anchor => anchor.href),
          images: [...document.images].flatMap(image => [image.currentSrc || image.src]).filter(Boolean),
        };
      });

      if (result.overflow) errors.push(`${path} @${width}: horizontal overflow`);
      if (result.mainCount !== 1 || result.h1Count !== 1) errors.push(`${path} @${width}: landmark or h1 count`);
      if (result.duplicateIds.length) errors.push(`${path} @${width}: duplicate IDs ${result.duplicateIds.join(", ")}`);
      if (result.unnamed.length) errors.push(`${path} @${width}: unnamed controls ${result.unnamed.join(" | ")}`);
      if (result.imagesWithoutAlt) errors.push(`${path} @${width}: image without alt`);
      if (result.headingJump) errors.push(`${path} @${width}: heading level jump`);
      if (failed.length) errors.push(`${path} @${width}: failed resources ${failed.join(", ")}`);
      if (consoleErrors.length) errors.push(`${path} @${width}: console errors ${consoleErrors.join(" | ")}`);
      if ((path === "/" || path === "/portfolio/") && result.canonical !== "https://hayisalanazi.sa/") {
        errors.push(`${path}: canonical is ${result.canonical}`);
      }
      if (path === "/" && /noindex/i.test(result.robots)) errors.push("root homepage still has noindex");
      result.links.filter(url => url.startsWith(base)).forEach(url => localLinks.add(url.split("#")[0]));
      result.images.filter(url => url.startsWith(base)).forEach(url => localImages.add(url));

      if (path === "/" && width === 320) {
        const menu = page.getByRole("button", { name: "القائمة" });
        if (!(await menu.isVisible())) errors.push("mobile menu button is not visible at 320px");
        else {
          await menu.click();
          if ((await menu.getAttribute("aria-expanded")) !== "true") errors.push("mobile menu did not expand");
        }
      }
      if (path === "/" && width === 390) {
        const cdp = await context.newCDPSession(page);
        const tree = await cdp.send("Accessibility.getFullAXTree");
        accessibilitySequence = tree.nodes
          .filter(node => !node.ignored && ["main", "navigation", "heading", "link", "button"].includes(node.role?.value))
          .map(node => ({ role: node.role.value, name: node.name?.value || "" }))
          .slice(0, 60);
        await cdp.detach();
        if (!accessibilitySequence.some(item => item.role === "heading" && item.name.includes("معرض أعمال هايس العنزي"))) {
          errors.push("canonical homepage heading is missing from the accessibility tree");
        }
      }
      checks += 1;
      page.off("requestfailed", onFailed);
      page.off("console", onConsole);
    }
  }

  for (const url of [...localLinks, ...localImages]) {
    const response = await context.request.get(url, { failOnStatusCode: false });
    if (response.status() >= 400) errors.push(`broken local target ${url}: HTTP ${response.status()}`);
  }

  await browser.close();
  const result = {
    pages: paths.length,
    widths,
    checks,
    localLinks: localLinks.size,
    localImages: localImages.size,
    accessibilitySequence,
    errors,
    passed: errors.length === 0,
  };
  console.log(JSON.stringify(result, null, 2));
  process.exit(errors.length ? 1 : 0);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
