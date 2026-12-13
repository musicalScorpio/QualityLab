import { fail, ok } from "./helpers.js";

const TEXT_SELECTOR = "input:not([type]):visible, input[type=text]:visible, input[type=email]:visible, input[type=search]:visible, input[type=url]:visible, input[type=tel]:visible, input[type=password]:visible, textarea:visible";
const TEXT_CASES = [
  { name: "empty", value: "" },
  { name: "whitespace", value: "   " },
  { name: "unicode", value: "Grüße 東京 😀" },
  { name: "markup", value: "<example>text</example>" },
  { name: "long", value: "A".repeat(1024) },
];

function pathFor(screen) {
  return screen.resolvedPath || screen.path;
}

export async function boundarySuite(ctx) {
  const { manifest, config, session } = ctx;
  if (!manifest.surfaces.includes("web_ui")) return [fail("boundary surface", "web_ui is not declared")];
  if (!session) return [fail("boundary browser", "Playwright browser is not available")];

  const checks = [];
  const screens = (manifest.web?.screens || []).slice(0, config.boundary?.maxScreens ?? 12);
  const maxInputs = config.boundary?.maxInputsPerScreen ?? 12;
  const timeout = config.web?.timeoutMs ?? 15000;

  for (const screen of screens) {
    const pathname = pathFor(screen);
    const page = await session.newPage();
    const pageErrors = [];
    const dialogs = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("dialog", async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss().catch(() => {});
    });
    try {
      const response = await page.goto(pathname, { waitUntil: "domcontentloaded", timeout });
      if (response && response.status() >= 400) {
        checks.push(fail(`boundary ${screen.path}`, `HTTP ${response.status()}`));
        continue;
      }

      const textInputs = page.locator(TEXT_SELECTOR);
      const textCount = Math.min(await textInputs.count(), maxInputs);
      for (let index = 0; index < textCount; index += 1) {
        const input = textInputs.nth(index);
        const metadata = await input.evaluate((element, inputIndex) => ({
          name: element.getAttribute("name") || element.id || `${element.tagName.toLowerCase()}-${inputIndex + 1}`,
          type: element.getAttribute("type") || element.tagName.toLowerCase(),
          required: element.required,
          maxLength: element.maxLength,
        }), index);
        for (const sample of TEXT_CASES) {
          try {
            await input.fill(sample.value, { timeout: 3000 });
            const state = await input.evaluate((element) => ({
              valueLength: element.value.length,
              valid: element.checkValidity(),
              validationMessage: element.validationMessage,
            }));
            if (sample.name === "empty" && metadata.required && state.valid) {
              checks.push(fail(`boundary ${screen.path} ${metadata.name} required`, "Required input accepts an empty value"));
            } else if (sample.name === "long" && metadata.maxLength >= 0 && state.valueLength > metadata.maxLength) {
              checks.push(fail(`boundary ${screen.path} ${metadata.name} max length`, `Accepted ${state.valueLength} characters despite maxlength=${metadata.maxLength}`));
            } else if (metadata.type === "email" && sample.name === "unicode" && state.valid) {
              checks.push(fail(`boundary ${screen.path} ${metadata.name} email format`, "Malformed email is reported as valid"));
            } else {
              checks.push(ok(`boundary ${screen.path} ${metadata.name} ${sample.name}`, `length=${state.valueLength}, valid=${state.valid}`));
            }
          } catch (error) {
            checks.push(fail(`boundary ${screen.path} ${metadata.name} ${sample.name}`, error.message));
          }
        }
      }

      const numbers = page.locator("input[type=number]:visible");
      const numberCount = Math.min(await numbers.count(), maxInputs);
      for (let index = 0; index < numberCount; index += 1) {
        const input = numbers.nth(index);
        const metadata = await input.evaluate((element, inputIndex) => ({
          name: element.getAttribute("name") || element.id || `number-${inputIndex + 1}`,
          min: element.min === "" ? null : Number(element.min),
          max: element.max === "" ? null : Number(element.max),
        }), index);
        for (const [label, value, shouldBeValid] of [
          ["minimum", metadata.min, true],
          ["below minimum", metadata.min == null ? null : metadata.min - 1, false],
          ["maximum", metadata.max, true],
          ["above maximum", metadata.max == null ? null : metadata.max + 1, false],
        ]) {
          if (value == null) continue;
          await input.fill(String(value));
          const valid = await input.evaluate((element) => element.checkValidity());
          if (valid !== shouldBeValid) checks.push(fail(`boundary ${screen.path} ${metadata.name} ${label}`, `value=${value}, valid=${valid}`));
          else checks.push(ok(`boundary ${screen.path} ${metadata.name} ${label}`, `value=${value}, valid=${valid}`));
        }
      }

      if (dialogs.length) checks.push(fail(`boundary ${screen.path} script dialog`, dialogs.join("; ")));
      if (pageErrors.length) checks.push(fail(`boundary ${screen.path} page errors`, pageErrors.join("; ")));
      if (textCount + numberCount === 0) checks.push(ok(`boundary ${screen.path} inventory`, "No editable boundary inputs on this screen"));
    } catch (error) {
      checks.push(fail(`boundary ${screen.path}`, error.message));
    } finally {
      await page.close().catch(() => {});
    }
  }
  return checks;
}
