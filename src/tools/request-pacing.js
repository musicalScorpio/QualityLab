import { setTimeout } from "node:timers/promises";

const policies = new WeakMap();

export function requestPolicy(config, manifest, inherited = null) {
  if (inherited) policies.set(config, inherited);
  if (policies.has(config)) return policies.get(config);
  const rate = Number(config.execution?.requestsPerSecondPerHost) || 0;
  if (rate <= 0 || !Number.isFinite(rate)) return null;
  const spacing = Math.ceil(1000 / rate) + 5;
  const origins = new Set([manifest.web?.baseURL, manifest.api?.baseURL].filter(Boolean).map((url) => new URL(url).origin));
  const apiOrigin = manifest.api?.baseURL ? new URL(manifest.api.baseURL).origin : null;
  const excludedApiPaths = new Set(config.api?.excludePaths || []);
  const lanes = new Map();
  const policy = {
    permits(value) {
      const url = new URL(value);
      return origins.has(url.origin) && !(url.origin === apiOrigin && excludedApiPaths.has(url.pathname));
    },
    async wait(value, signal) {
      const url = new URL(value);
      if (!policy.permits(url)) throw new Error(`Request outside the configured target scope: ${url.origin}${url.pathname}`);
      const prior = lanes.get(url.hostname) || { queue: Promise.resolve(), last: -Infinity };
      const ready = prior.queue.then(async () => {
        const delay = Math.max(0, Math.ceil(prior.last + spacing - performance.now()));
        if (delay) await setTimeout(delay, undefined, { signal });
        signal?.throwIfAborted();
        prior.last = performance.now();
      });
      prior.queue = ready.catch(() => {});
      lanes.set(url.hostname, prior);
      await ready;
    },
    async fetch(url, init) {
      await policy.wait(url, init.signal);
      return fetch(url, { ...init, redirect: "manual" });
    },
  };
  policies.set(config, policy);
  return policy;
}
