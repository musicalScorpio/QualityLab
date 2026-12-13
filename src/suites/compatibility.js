import { fail, ok } from "./helpers.js";
import { openBrowser } from "../browser.js";

async function layoutSnapshot(page) {
  return page.evaluate(() => {
    const visible = (node) => {
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return style.visibility !== "hidden" && style.display !== "none" && rect.width > 0 && rect.height > 0;
    };
    const nodes = [...document.querySelectorAll("a[href],button,input,select,textarea,label,h1,h2,h3,h4,h5,h6,[data-test],[data-testid]")]
      .filter(visible)
      .slice(0, 300);
    const keyFor = (node, index) => node.id
      || node.getAttribute("data-testid")
      || node.getAttribute("data-test")
      || node.getAttribute("name")
      || `${node.tagName.toLowerCase()}:${(node.innerText || node.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 60)}:${index}`;
    const records = nodes.map((node, index) => {
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return {
        key: keyFor(node, index),
        tag: node.tagName.toLowerCase(),
        x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height),
        textAlign: style.textAlign, fontSize: style.fontSize, lineHeight: style.lineHeight,
        padding: `${style.paddingTop} ${style.paddingRight} ${style.paddingBottom} ${style.paddingLeft}`,
        clipped: rect.left < -1 || rect.right > document.documentElement.clientWidth + 1,
        textClipped: node.scrollWidth > node.clientWidth + 1 && ["hidden", "clip"].includes(style.overflowX),
      };
    });
    const interactive = nodes.filter((node) => node.matches("a[href],button,input,select,textarea")).slice(0, 150);
    const overlaps = [];
    for (let left = 0; left < interactive.length; left += 1) {
      const a = interactive[left];
      const ar = a.getBoundingClientRect();
      for (let right = left + 1; right < interactive.length; right += 1) {
        const b = interactive[right];
        if (a.contains(b) || b.contains(a)) continue;
        const br = b.getBoundingClientRect();
        const width = Math.min(ar.right, br.right) - Math.max(ar.left, br.left);
        const height = Math.min(ar.bottom, br.bottom) - Math.max(ar.top, br.top);
        if (width > 4 && height > 4) overlaps.push(`${keyFor(a, left)} <> ${keyFor(b, right)}`);
      }
    }
    return {
      bodyWidth: document.body?.scrollWidth || 0,
      viewportWidth: document.documentElement.clientWidth,
      textLength: document.body?.innerText?.trim().length || 0,
      brokenImages: [...document.images].filter((image) => image.complete && image.naturalWidth === 0).map((image) => image.currentSrc || image.src).slice(0, 20),
      clipped: records.filter((item) => item.clipped).map((item) => item.key),
      textClipped: records.filter((item) => item.textClipped).map((item) => item.key),
      overlaps: overlaps.slice(0, 20),
      nodes: records,
    };
  });
}

function compareLayouts(reference, candidate, maximum) {
  const left = new Map(reference.nodes.map((item) => [item.key, item]));
  const differences = [];
  for (const item of candidate.nodes) {
    const baseline = left.get(item.key);
    if (!baseline) continue;
    const geometry = Math.max(Math.abs(item.x - baseline.x), Math.abs(item.y - baseline.y), Math.abs(item.width - baseline.width), Math.abs(item.height - baseline.height));
    if (geometry > maximum || item.textAlign !== baseline.textAlign || item.padding !== baseline.padding) {
      differences.push(`${item.key} geometry=${geometry}px align=${baseline.textAlign}->${item.textAlign}`);
    }
  }
  return differences;
}

export async function compatibilitySuite(ctx) {
  if (!ctx.manifest.surfaces.includes("web_ui") || !ctx.session) return [fail("compatibility browser", "A web UI and Playwright browser are required")];
  const settings = ctx.config.compatibility || {};
  const browsers = settings.browsers || ["chromium", "firefox", "webkit"];
  const viewports = settings.viewports || [
    { name: "mobile", width: 390, height: 844 },
    { name: "tablet", width: 768, height: 1024 },
    { name: "desktop", width: 1440, height: 900 },
  ];
  const checks = [];
  const snapshots = new Map();
  for (const browserName of browsers) {
    let owned = null;
    const session = ctx.session.browserName === browserName
      ? ctx.session
      : await openBrowser(ctx.config, ctx.auth, ctx.manifest, ctx.runContext, { browserName, identity: ctx.identity }).catch((error) => {
        checks.push(fail(`compatibility browser ${browserName}`, error.message, { classification: "test-design-or-setup" }));
        return null;
      });
    if (!session) continue;
    if (session !== ctx.session) owned = session;
    session.setActiveSuite(`compatibility-${browserName}`);
    try {
      for (const screen of ctx.manifest.web?.screens || []) {
        for (const viewport of viewports) {
          const page = await session.newPage();
          const name = `compatibility ${browserName} ${screen.path} ${viewport.name}`;
          try {
            await page.setViewportSize({ width: viewport.width, height: viewport.height });
            const response = await page.goto(screen.resolvedPath || screen.path, { waitUntil: "domcontentloaded", timeout: ctx.config.web?.timeoutMs ?? 15000 });
            if (response && response.status() >= 400) throw new Error(`HTTP ${response.status()}`);
            const snapshot = await layoutSnapshot(page);
            snapshots.set(`${browserName}|${screen.path}|${viewport.name}`, snapshot);
            if (!snapshot.textLength) throw new Error("Page has no visible text content");
            if (snapshot.bodyWidth > snapshot.viewportWidth + 2) throw new Error(`Horizontal overflow ${snapshot.bodyWidth}px exceeds viewport ${snapshot.viewportWidth}px`);
            if (snapshot.brokenImages.length) throw new Error(`Broken images: ${snapshot.brokenImages.join(", ")}`);
            if (snapshot.clipped.length) throw new Error(`Horizontally clipped controls: ${snapshot.clipped.join(", ")}`);
            if (snapshot.textClipped.length) throw new Error(`Clipped text: ${snapshot.textClipped.join(", ")}`);
            if (snapshot.overlaps.length) throw new Error(`Overlapping interactive controls: ${snapshot.overlaps.join(", ")}`);
            checks.push(ok(name, `${viewport.width}x${viewport.height}; structural layout passed`));
          } catch (error) { checks.push(fail(name, error.message)); }
          finally { await page.close().catch(() => {}); }
        }
      }
    } finally {
      if (owned) await owned.close();
    }
  }
  const referenceBrowser = browsers[0];
  const maximum = settings.maxLayoutDifferencePx ?? 12;
  for (const screen of ctx.manifest.web?.screens || []) for (const viewport of viewports) {
    const reference = snapshots.get(`${referenceBrowser}|${screen.path}|${viewport.name}`);
    if (!reference) continue;
    for (const browserName of browsers.slice(1)) {
      const candidate = snapshots.get(`${browserName}|${screen.path}|${viewport.name}`);
      if (!candidate) continue;
      const differences = compareLayouts(reference, candidate, maximum);
      const name = `cross-browser layout ${screen.path} ${viewport.name} ${referenceBrowser} vs ${browserName}`;
      if (differences.length) checks.push(fail(name, `${differences.length} material layout difference(s): ${differences.slice(0, 10).join("; ")}`));
      else checks.push(ok(name, `No material layout differences above ${maximum}px`));
    }
  }
  return checks;
}
