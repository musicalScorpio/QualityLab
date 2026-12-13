export function locatorFor(page, selector) {
  const role = String(selector || "").match(/^role=([a-zA-Z0-9_-]+)\[name=(?:"([^"]*)"|'([^']*)')\](?:\[exact=(true|false)\])?$/);
  if (role) return page.getByRole(role[1], { name: role[2] ?? role[3] ?? "", exact: role[4] === "true" });
  return page.locator(selector);
}

export async function performBrowserAction(locator, { type, value }, timeout) {
  const options = { timeout };
  switch (type) {
    case "click": return locator.click(options);
    case "fill": return locator.fill(String(value ?? ""), options);
    case "press": return locator.press(String(value), options);
    case "check": return locator.check(options);
    case "select": return locator.selectOption(String(value), options);
    case "hover": return locator.hover(options);
    case "waitFor": return locator.waitFor({ ...options, state: String(value || "visible") });
    default: throw new Error(`Unknown browser action ${type}`);
  }
}
