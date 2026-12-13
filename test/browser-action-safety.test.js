import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { chromium } from "playwright";
import { guardReadOnlyBrowserRequests, verifyReadOnlyBrowserAction } from "../src/tools/browser-action-safety.js";

test("read-only form navigation and GET search run, while POST is blocked", async (t) => {
  let writeRequests = 0;
  const server = createServer((request, response) => {
    if (request.method === "POST") writeRequests += 1;
    response.setHeader("content-type", "text/html");
    if (request.url?.startsWith("/search")) {
      response.end("<h1>Results</h1>");
      return;
    }
    response.end(`
      <a href="#/auth/register">Register</a>
      <form action="/search" method="get">
        <input type="search" name="q" value="hammer">
        <button data-test="search-submit" type="submit">Search</button>
      </form>
      <form action="/records" method="post">
        <input type="search" name="q">
        <button data-test="submit-search" type="submit">Search</button>
      </form>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const actions = [
      { type: "click", selector: "a[href='#/auth/register']", value: null },
      { type: "click", selector: "[data-test='search-submit']", value: null },
      { type: "click", selector: "[data-test='submit-search']", value: null },
    ];
    const check = await guardReadOnlyBrowserRequests(page, actions);
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const [entry, search, deceptiveSearch] = actions;
    await verifyReadOnlyBrowserAction(page.locator(entry.selector), entry, 3000);
    await page.locator(entry.selector).click();
    assert.equal(new URL(page.url()).hash, "#/auth/register");
    await assert.rejects(verifyReadOnlyBrowserAction(page.locator(deceptiveSearch.selector), deceptiveSearch, 3000), /could not be verified/);
    await verifyReadOnlyBrowserAction(page.locator(search.selector), search, 3000);
    await page.locator(search.selector).click();
    await page.waitForURL("**/search?q=hammer");
    assert.doesNotThrow(check);
    await page.evaluate(() => fetch("/records", { method: "POST" }).catch(() => {}));
    assert.throws(check, /POST request; it was blocked/);
    assert.equal(writeRequests, 0);
  } finally {
    await browser.close();
  }
});
