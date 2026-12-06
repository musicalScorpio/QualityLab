export async function openBrowser(config, auth, manifest) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({
    headless: config.web?.headless !== false,
  });
  const context = await browser.newContext({
    baseURL: manifest.web?.baseURL || undefined,
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: auth?.headers || {},
  });

  const storage = config.auth?.ui?.storage;
  if (auth?.token && storage && typeof storage === "object") {
    const entries = Object.entries(storage).map(([key, value]) => [
      key,
      String(value).split("$token").join(auth.token),
    ]);
    await context.addInitScript((pairs) => {
      for (const [key, value] of pairs) {
        try {
          window.localStorage.setItem(key, value);
        } catch {
          // storage may be unavailable for this page
        }
      }
    }, entries);
  }

  const cookies = config.auth?.ui?.cookies;
  if (Array.isArray(cookies) && cookies.length) {
    await context.addCookies(
      cookies.map((cookie) => ({
        ...cookie,
        value: String(cookie.value).split("$token").join(auth?.token || ""),
      })),
    );
  }

  return {
    browser,
    context,
    async newPage() {
      return context.newPage();
    },
    async close() {
      await context.close().catch(() => {});
      await browser.close().catch(() => {});
    },
  };
}
