import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { fail, ok, skip } from "./helpers.js";

function slug(route) {
  const cleaned = route.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return cleaned || "root";
}

async function readPng(file) {
  try {
    return PNG.sync.read(await readFile(file));
  } catch {
    return null;
  }
}

function ratio(diff, width, height) {
  return diff / Math.max(1, width * height);
}

export async function visualSuite(ctx) {
  const { manifest, config, session } = ctx;
  if (!manifest.surfaces.includes("web_ui")) {
    return [skip("visual surface", "web_ui is not declared")];
  }
  if (!manifest.web?.baseURL) {
    return [fail("visual target", "web.baseURL is not configured")];
  }
  if (!session) {
    return [fail("visual browser", "Playwright browser is not available")];
  }

  const settings = config.visual || {};
  const baselineDir = path.resolve(
    manifest.root,
    settings.baselineDir || ".qualitylab/visual-baselines",
  );
  const diffDir = path.resolve(
    manifest.root,
    config.report?.dir || ".qualitylab/reports",
    "visual",
  );
  await mkdir(baselineDir, { recursive: true });
  const maxRatio = settings.maxDiffPixelRatio ?? 0.01;
  const threshold = settings.threshold ?? 0.1;
  const timeout = config.web?.timeoutMs ?? 15000;
  const maskSelectors = Array.isArray(settings.maskSelectors) ? settings.maskSelectors : [];

  const checks = [];
  for (const screen of manifest.web.screens || []) {
    const name = `visual ${screen.path}`;
    const page = await session.newPage();
    try {
      await page.emulateMedia({ reducedMotion: "reduce" });
      const response = await page.goto(screen.resolvedPath, {
        waitUntil: "domcontentloaded",
        timeout,
      });
      await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
      const status = response ? response.status() : null;
      if (screen.dynamic && status === 404) {
        checks.push(skip(name, "dynamic route returned 404"));
        continue;
      }
      const image = await page.screenshot({
        fullPage: true,
        animations: "disabled",
        caret: "hide",
        mask: maskSelectors.map((selector) => page.locator(selector)),
      });
      const file = path.join(baselineDir, `${slug(screen.path)}.png`);
      const baseline = await readPng(file);
      if (!baseline) {
        if (settings.updateBaselines === true) {
          await writeFile(file, image);
          checks.push(ok(name, `baseline explicitly created at ${path.relative(manifest.root, file)}`));
        } else {
          checks.push(fail(name, `baseline missing at ${path.relative(manifest.root, file)}; rerun with visual.updateBaselines=true only in an authorized baseline-generation workflow`));
        }
        continue;
      }
      const current = PNG.sync.read(image);
      if (current.width !== baseline.width || current.height !== baseline.height) {
        checks.push(
          fail(
            name,
            `size changed ${baseline.width}x${baseline.height} -> ${current.width}x${current.height}`,
          ),
        );
        continue;
      }
      const diff = new PNG({ width: current.width, height: current.height });
      const changed = pixelmatch(
        baseline.data,
        current.data,
        diff.data,
        current.width,
        current.height,
        { threshold, includeAA: false },
      );
      const changedRatio = ratio(changed, current.width, current.height);
      if (changedRatio <= maxRatio) {
        checks.push(ok(name, `${(changedRatio * 100).toFixed(2)}% pixels changed`));
      } else {
        await mkdir(diffDir, { recursive: true });
        const diffFile = path.join(diffDir, `${slug(screen.path)}-diff.png`);
        await writeFile(diffFile, PNG.sync.write(diff));
        checks.push(
          fail(
            name,
            `${(changedRatio * 100).toFixed(2)}% pixels changed (max ${(maxRatio * 100).toFixed(2)}%); diff ${path.relative(manifest.root, diffFile)}`,
          ),
        );
      }
    } catch (error) {
      checks.push(fail(name, error.message));
    } finally {
      await page.close().catch(() => {});
    }
  }
  return checks;
}
