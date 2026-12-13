import { createExecutionContext } from "./runner.js";
import { startServers } from "./servers.js";
import { exploreWebApplication } from "./suites/e2e.js";
import { discoverSiteMetadata } from "./tools/site-metadata.js";
import { guardReadOnlyBrowserRequests } from "./tools/browser-action-safety.js";
import { ensureOperations } from "./operations.js";
import { createHttpClient } from "./http.js";
import { requestPolicy } from "./tools/request-pacing.js";

export async function discoverRuntimeApplication({ projectDir, config, manifest, runContext = null, discoveryOnly = false, log = () => {} }) {
  const hasWeb = manifest.surfaces.includes("web_ui") && manifest.web?.baseURL;
  const shouldDiscoverApi = manifest.api?.baseURL && manifest.surfaces.includes("rest_api");
  if (!hasWeb && !shouldDiscoverApi) return { graph: null, checks: [], authentication: null };
  const discoveryConfig = {
    ...config,
    readOnlyDiscovery: true,
    web: discoveryOnly && !config.web?.maxPages ? { ...config.web, maxPages: 40 } : config.web,
    evidence: { ...config.evidence, screenshots: "none", traces: false },
    safety: { ...config.safety, allowDataMutation: false, allowDestructive: false, mutationRules: [] },
    servers: config.servers?.length ? config.servers : manifest.servers || [],
  };
  const network = requestPolicy(config, manifest);
  requestPolicy(discoveryConfig, manifest, network);
  const servers = await startServers(discoveryConfig, projectDir, log);
  let ctx;
  try {
    const discoverApi = async () => {
      if (!shouldDiscoverApi) return;
      const http = createHttpClient({ baseURL: manifest.api.baseURL, timeoutMs: config.api?.timeoutMs, network });
      try {
        await ensureOperations({ config, manifest, http }, { redirect: "manual" });
      } catch (error) {
        manifest.warnings.push(`API inventory unavailable: ${error.message}`);
      }
    };
    const [apiInventory, siteMetadata] = await Promise.allSettled([
      discoverApi(),
      hasWeb ? discoverSiteMetadata(manifest.web.baseURL, { network }) : null,
    ]);
    if (apiInventory.status === "rejected") throw apiInventory.reason;
    if (siteMetadata.status === "rejected") throw siteMetadata.reason;
    if (!hasWeb) return { graph: null, checks: [], authentication: null };
    manifest.web.siteMetadata = siteMetadata.value;
    runContext?.writeJson("runtime-discovery/site-metadata.json", manifest.web.siteMetadata, "site-metadata");
    ctx = await createExecutionContext({ config: discoveryConfig, manifest, log, runContext });
    const aggregate = { pages: [], edges: [], actions: [], coverage: { pages: 0, links: 0, buttons: 0, forms: 0, controls: 0, exercisedActions: 0, reusedActions: 0 } };
    const checks = [];
    const authenticationProfiles = [];
    for (const identity of ctx.browserIdentities) {
      ctx.setActiveIdentity(identity);
      const session = await ctx.ensureBrowser(identity);
      await guardReadOnlyBrowserRequests(session.context, [], {
        always: true,
        origin: new URL(manifest.web.baseURL).origin,
        onBlocked: (method, reason) => runContext?.event({
          phase: "DISCOVERING_RUNTIME", event: "discovery_request_blocked", level: "debug",
          message: `${method} blocked during discovery`, data: { identity, reason },
        }),
      });
      session.setActiveSuite(identity ? `runtime-discovery-${identity}` : "runtime-discovery");
      const artifact = identity ? `runtime-discovery/${String(identity).replace(/[^a-zA-Z0-9_-]+/g, "-")}.json` : "runtime-discovery/anonymous.json";
      const explored = await exploreWebApplication(ctx, { artifactPath: artifact, reuseForE2E: true });
      checks.push(...explored.checks.map((check) => ({ ...check, name: identity ? `[${identity}] ${check.name}` : check.name, identity: identity || null })));
      if (explored.graph) {
        aggregate.pages.push(...explored.graph.pages.map((page) => ({ ...page, identity: identity || null })));
        aggregate.edges.push(...explored.graph.edges.map((edge) => ({ ...edge, identity: identity || null })));
        aggregate.actions.push(...explored.graph.actions.map((action) => ({ ...action, identity: identity || null })));
        for (const key of Object.keys(aggregate.coverage)) aggregate.coverage[key] += Number(explored.graph.coverage?.[key] || 0);
      }
      authenticationProfiles.push({ identity: identity || null, ...session.authentication });
    }
    manifest.web.runtimeGraph = aggregate;
    runContext?.writeJson("runtime-discovery.json", aggregate, "runtime-exploration");
    return {
      checks,
      graph: aggregate,
      authentication: {
        configured: Boolean(config.auth),
        profiles: authenticationProfiles,
        authenticated: authenticationProfiles.every((profile) => profile.authenticated !== false),
        method: authenticationProfiles.length > 1 ? "multiple" : authenticationProfiles[0]?.method || "none",
      },
    };
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    await servers.stop().catch(() => {});
  }
}
