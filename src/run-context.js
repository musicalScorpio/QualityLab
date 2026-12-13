import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sha256 } from "./tools/hash.js";
import { redact, sanitizeObject } from "./tools/secrets.js";

export { redact, sanitizeObject } from "./tools/secrets.js";

export class RunContext {
  constructor({ projectDir, runId, store, consoleLog = () => {} }) {
    this.projectDir = path.resolve(projectDir);
    this.runId = runId;
    this.store = store;
    this.consoleLog = consoleLog;
    this.runDir = path.join(this.projectDir, ".qualitylab", "runs", runId);
    this.eventsFile = path.join(this.runDir, "events.jsonl");
    this.logFile = path.join(this.runDir, "qualitylab.log");
    this.artifactSequences = new Map();
    for (const name of ["findings", "screenshots", "traces", "videos", "har", "coverage", "generated-tests", "reports", "logs", "handoffs"]) {
      mkdirSync(path.join(this.runDir, name), { recursive: true });
    }
  }

  nextSequence(name) {
    const next = (this.artifactSequences.get(name) || 0) + 1;
    this.artifactSequences.set(name, next);
    return next;
  }

  event(entry) {
    const sanitized = {
      timestamp: entry.timestamp || new Date().toISOString(),
      phase: entry.phase || null,
      suite: entry.suite || null,
      testId: entry.testId || null,
      level: entry.level || "info",
      event: entry.event,
      message: entry.message ? redact(entry.message) : null,
      data: sanitizeObject(entry.data ?? null),
    };
    const sequence = this.store.appendEvent(this.runId, sanitized);
    const persisted = { sequence, run_id: this.runId, ...sanitized };
    appendFileSync(this.eventsFile, `${JSON.stringify(persisted)}\n`, "utf8");
    const message = `${sanitized.timestamp} ${sanitized.level.toUpperCase()} ${sanitized.phase || "run"} ${sanitized.event}${sanitized.message ? ` - ${sanitized.message}` : ""}`;
    appendFileSync(this.logFile, `${message}\n`, "utf8");
    if (sanitized.level !== "debug") this.consoleLog(sanitized.message || sanitized.event);
    return sequence;
  }

  beginPhase(name, detail = null) {
    const phaseId = this.store.beginPhase(this.runId, name, detail);
    this.event({ phase: name, event: "phase_started", message: name, data: detail });
    return phaseId;
  }

  finishPhase(phaseId, name, status, detail = null) {
    this.store.finishPhase(phaseId, status, detail);
    this.event({ phase: name, level: status === "failed" ? "error" : "info", event: "phase_finished", message: `${name}: ${status}`, data: detail });
  }

  writeJson(relativePath, value, type = "json") {
    const file = path.resolve(this.runDir, relativePath);
    if (!file.startsWith(`${this.runDir}${path.sep}`)) throw new Error("Artifact path escapes run directory");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(sanitizeObject(value), null, 2)}\n`, "utf8");
    return this.registerArtifact(file, type, "application/json", "sanitized");
  }

  writeText(relativePath, value, type = "text", contentType = "text/plain") {
    const file = path.resolve(this.runDir, relativePath);
    if (!file.startsWith(`${this.runDir}${path.sep}`)) throw new Error("Artifact path escapes run directory");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, redact(value), "utf8");
    return this.registerArtifact(file, type, contentType, "sanitized");
  }

  registerArtifact(file, type, contentType = "application/octet-stream", redactionStatus = "unreviewed") {
    const absolute = path.resolve(file);
    if (!absolute.startsWith(`${this.runDir}${path.sep}`)) throw new Error("Only run-scoped artifacts can be registered");
    const bytes = readFileSync(absolute);
    const relativePath = path.relative(this.projectDir, absolute);
    return this.store.addArtifact(this.runId, {
      type,
      relativePath,
      contentType,
      sizeBytes: statSync(absolute).size,
      sha256: sha256(bytes),
      redactionStatus,
    });
  }
}
