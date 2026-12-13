import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createId, createUlid } from "./ids.js";

const SCHEMA_VERSION = 1;

function json(value) {
  return value == null ? null : JSON.stringify(value);
}

function parsed(value, fallback = null) {
  if (value == null) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function isoNow() {
  return new Date().toISOString();
}

function hydrateRun(row) {
  if (!row) return null;
  return {
    ...row,
    config: parsed(row.config_json, {}),
    summary: parsed(row.summary_json, null),
    config_json: undefined,
    summary_json: undefined,
  };
}

export function defaultDatabasePath(projectDir) {
  return path.join(path.resolve(projectDir), ".qualitylab", "qualitylab.db");
}

export class QualityStore {
  constructor(file) {
    this.file = path.resolve(file);
    mkdirSync(path.dirname(this.file), { recursive: true });
    this.db = new DatabaseSync(this.file);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
    this.migrate();
  }

  migrate() {
    const current = Number(this.db.prepare("PRAGMA user_version").get().user_version || 0);
    if (current > SCHEMA_VERSION) {
      throw new Error(`QualityLab database schema ${current} is newer than supported ${SCHEMA_VERSION}`);
    }
    if (current < 1) {
      this.db.exec(`
        BEGIN;
        CREATE TABLE IF NOT EXISTS projects (
          project_id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          root TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS targets (
          target_id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
          base_url TEXT NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE(project_id, base_url)
        );
        CREATE TABLE IF NOT EXISTS runs (
          run_id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(project_id),
          target_id TEXT REFERENCES targets(target_id),
          status TEXT NOT NULL,
          profile TEXT NOT NULL,
          source_root TEXT,
          source_revision TEXT,
          seed INTEGER NOT NULL,
          qualitylab_version TEXT,
          config_hash TEXT,
          config_json TEXT NOT NULL,
          summary_json TEXT,
          error TEXT,
          started_at TEXT NOT NULL,
          finished_at TEXT,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS run_phases (
          phase_id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          status TEXT NOT NULL,
          detail_json TEXT,
          started_at TEXT NOT NULL,
          finished_at TEXT
        );
        CREATE TABLE IF NOT EXISTS run_events (
          sequence INTEGER PRIMARY KEY AUTOINCREMENT,
          run_id TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
          timestamp TEXT NOT NULL,
          phase TEXT,
          suite TEXT,
          test_id TEXT,
          level TEXT NOT NULL,
          event TEXT NOT NULL,
          message TEXT,
          data_json TEXT
        );
        CREATE TABLE IF NOT EXISTS application_models (
          run_id TEXT PRIMARY KEY REFERENCES runs(run_id) ON DELETE CASCADE,
          model_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS test_plans (
          run_id TEXT PRIMARY KEY REFERENCES runs(run_id) ON DELETE CASCADE,
          plan_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS test_cases (
          test_id TEXT NOT NULL,
          run_id TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
          suite TEXT NOT NULL,
          title TEXT NOT NULL,
          status TEXT NOT NULL,
          metadata_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY(run_id, test_id)
        );
        CREATE TABLE IF NOT EXISTS test_executions (
          execution_id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
          test_id TEXT NOT NULL,
          status TEXT NOT NULL,
          detail TEXT,
          duration_ms INTEGER,
          evidence_json TEXT,
          started_at TEXT NOT NULL,
          finished_at TEXT NOT NULL,
          FOREIGN KEY(run_id, test_id) REFERENCES test_cases(run_id, test_id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS findings (
          finding_id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
          fingerprint TEXT NOT NULL,
          severity TEXT NOT NULL,
          confidence TEXT NOT NULL,
          status TEXT NOT NULL,
          suite TEXT,
          test_id TEXT,
          title TEXT NOT NULL,
          description TEXT,
          reproduction_json TEXT,
          evidence_json TEXT,
          points INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(run_id, fingerprint)
        );
        CREATE TABLE IF NOT EXISTS artifacts (
          artifact_id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
          type TEXT NOT NULL,
          relative_path TEXT NOT NULL,
          content_type TEXT,
          size_bytes INTEGER,
          sha256 TEXT,
          redaction_status TEXT NOT NULL DEFAULT 'unreviewed',
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_runs_started ON runs(started_at DESC);
        CREATE INDEX IF NOT EXISTS idx_runs_status ON runs(status);
        CREATE INDEX IF NOT EXISTS idx_events_run_seq ON run_events(run_id, sequence);
        CREATE INDEX IF NOT EXISTS idx_tests_run_suite ON test_cases(run_id, suite);
        CREATE INDEX IF NOT EXISTS idx_findings_run_severity ON findings(run_id, severity);
        PRAGMA user_version=1;
        COMMIT;
      `);
    }
  }

  close() {
    this.db.close();
  }

  ensureProject({ name, root }) {
    const normalized = path.resolve(root);
    const existing = this.db.prepare("SELECT * FROM projects WHERE root = ?").get(normalized);
    const now = isoNow();
    if (existing) {
      this.db.prepare("UPDATE projects SET name = ?, updated_at = ? WHERE project_id = ?").run(name, now, existing.project_id);
      return existing.project_id;
    }
    const projectId = createId("PRJ");
    this.db.prepare("INSERT INTO projects(project_id,name,root,created_at,updated_at) VALUES(?,?,?,?,?)")
      .run(projectId, name, normalized, now, now);
    return projectId;
  }

  ensureTarget(projectId, baseURL) {
    if (!baseURL) return null;
    const existing = this.db.prepare("SELECT target_id FROM targets WHERE project_id = ? AND base_url = ?")
      .get(projectId, baseURL);
    if (existing) return existing.target_id;
    const targetId = createId("TGT");
    this.db.prepare("INSERT INTO targets(target_id,project_id,base_url,created_at) VALUES(?,?,?,?)")
      .run(targetId, projectId, baseURL, isoNow());
    return targetId;
  }

  createRun({ projectId, targetId = null, profile = "standard", sourceRoot, sourceRevision = null, seed, version, configHash = null, config = {} }) {
    const runId = createUlid();
    const now = isoNow();
    this.db.prepare(`INSERT INTO runs(
      run_id,project_id,target_id,status,profile,source_root,source_revision,seed,qualitylab_version,config_hash,config_json,started_at,updated_at
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      runId, projectId, targetId, "created", profile, sourceRoot, sourceRevision, seed, version, configHash, json(config), now, now,
    );
    return runId;
  }

  updateRun(runId, { status, summary, error = null, finished = false }) {
    const current = this.getRun(runId);
    if (!current) throw new Error(`Unknown run ${runId}`);
    const now = isoNow();
    this.db.prepare("UPDATE runs SET status=?, summary_json=?, error=?, finished_at=?, updated_at=? WHERE run_id=?")
      .run(status ?? current.status, summary === undefined ? json(current.summary) : json(summary), error, finished ? now : current.finished_at, now, runId);
  }

  beginPhase(runId, name, detail = null) {
    const phaseId = createId("PHS");
    this.db.prepare("INSERT INTO run_phases(phase_id,run_id,name,status,detail_json,started_at) VALUES(?,?,?,?,?,?)")
      .run(phaseId, runId, name, "running", json(detail), isoNow());
    return phaseId;
  }

  finishPhase(phaseId, status, detail = null) {
    this.db.prepare("UPDATE run_phases SET status=?, detail_json=?, finished_at=? WHERE phase_id=?")
      .run(status, json(detail), isoNow(), phaseId);
  }

  appendEvent(runId, entry) {
    const timestamp = entry.timestamp || isoNow();
    const result = this.db.prepare(`INSERT INTO run_events(
      run_id,timestamp,phase,suite,test_id,level,event,message,data_json
    ) VALUES(?,?,?,?,?,?,?,?,?)`).run(
      runId, timestamp, entry.phase || null, entry.suite || null, entry.testId || null,
      entry.level || "info", entry.event, entry.message || null, json(entry.data),
    );
    return Number(result.lastInsertRowid);
  }

  saveApplicationModel(runId, model) {
    this.db.prepare(`INSERT INTO application_models(run_id,model_json,created_at) VALUES(?,?,?)
      ON CONFLICT(run_id) DO UPDATE SET model_json=excluded.model_json, created_at=excluded.created_at`)
      .run(runId, json(model), isoNow());
  }

  saveTestPlan(runId, plan) {
    this.db.prepare(`INSERT INTO test_plans(run_id,plan_json,created_at) VALUES(?,?,?)
      ON CONFLICT(run_id) DO UPDATE SET plan_json=excluded.plan_json, created_at=excluded.created_at`)
      .run(runId, json(plan), isoNow());
  }

  saveTestResult(runId, suite, check, durationMs = null) {
    const testId = check.testId || createId("TST");
    const now = isoNow();
    const metadata = { name: check.name, detail: check.detail ?? null, severity: check.severity || "medium", ...check.metadata };
    this.db.prepare("INSERT OR REPLACE INTO test_cases(test_id,run_id,suite,title,status,metadata_json,created_at) VALUES(?,?,?,?,?,?,?)")
      .run(testId, runId, suite, check.name, check.status, json(metadata), now);
    this.db.prepare(`INSERT INTO test_executions(
      execution_id,run_id,test_id,status,detail,duration_ms,evidence_json,started_at,finished_at
    ) VALUES(?,?,?,?,?,?,?,?,?)`).run(
      createId("EXE"), runId, testId, check.status, check.detail || null, durationMs, json(check.evidence || []), now, now,
    );
    return testId;
  }

  upsertFinding(runId, finding) {
    const existing = this.db.prepare("SELECT finding_id FROM findings WHERE run_id=? AND fingerprint=?")
      .get(runId, finding.fingerprint);
    const now = isoNow();
    if (existing) {
      this.db.prepare(`UPDATE findings SET severity=?,confidence=?,status=?,description=?,reproduction_json=?,evidence_json=?,points=?,updated_at=? WHERE finding_id=?`)
        .run(finding.severity, finding.confidence, finding.status, finding.description || null, json(finding.reproduction), json(finding.evidence), finding.points || 0, now, existing.finding_id);
      return existing.finding_id;
    }
    const findingId = createId("QLF");
    this.db.prepare(`INSERT INTO findings(
      finding_id,run_id,fingerprint,severity,confidence,status,suite,test_id,title,description,reproduction_json,evidence_json,points,created_at,updated_at
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      findingId, runId, finding.fingerprint, finding.severity, finding.confidence, finding.status,
      finding.suite || null, finding.testId || null, finding.title, finding.description || null,
      json(finding.reproduction), json(finding.evidence), finding.points || 0, now, now,
    );
    return findingId;
  }

  addArtifact(runId, artifact) {
    const artifactId = createId("ART");
    this.db.prepare(`INSERT INTO artifacts(
      artifact_id,run_id,type,relative_path,content_type,size_bytes,sha256,redaction_status,created_at
    ) VALUES(?,?,?,?,?,?,?,?,?)`).run(
      artifactId, runId, artifact.type, artifact.relativePath, artifact.contentType || null,
      artifact.sizeBytes ?? null, artifact.sha256 || null, artifact.redactionStatus || "unreviewed", isoNow(),
    );
    return artifactId;
  }

  getRun(runId) {
    return hydrateRun(this.db.prepare("SELECT * FROM runs WHERE run_id=?").get(runId));
  }

  listRuns({ status = null, limit = 50, before = null } = {}) {
    const bounded = Math.max(1, Math.min(Number(limit) || 50, 200));
    const clauses = [];
    const values = [];
    if (status) { clauses.push("status = ?"); values.push(status); }
    if (before) { clauses.push("run_id < ?"); values.push(before); }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db.prepare(`SELECT * FROM runs ${where} ORDER BY run_id DESC LIMIT ?`).all(...values, bounded).map(hydrateRun);
  }

  getPhases(runId) {
    return this.db.prepare("SELECT * FROM run_phases WHERE run_id=? ORDER BY started_at").all(runId)
      .map((row) => ({ ...row, detail: parsed(row.detail_json), detail_json: undefined }));
  }

  getEvents(runId, { after = 0, limit = 200 } = {}) {
    const bounded = Math.max(1, Math.min(Number(limit) || 200, 1000));
    return this.db.prepare("SELECT * FROM run_events WHERE run_id=? AND sequence>? ORDER BY sequence LIMIT ?")
      .all(runId, Number(after) || 0, bounded)
      .map((row) => ({ ...row, data: parsed(row.data_json), data_json: undefined }));
  }

  getApplicationModel(runId) {
    const row = this.db.prepare("SELECT model_json FROM application_models WHERE run_id=?").get(runId);
    return parsed(row?.model_json);
  }

  getTestPlan(runId) {
    const row = this.db.prepare("SELECT plan_json FROM test_plans WHERE run_id=?").get(runId);
    return parsed(row?.plan_json);
  }

  getTests(runId, { suite = null, status = null } = {}) {
    const clauses = ["run_id=?"];
    const values = [runId];
    if (suite) { clauses.push("suite=?"); values.push(suite); }
    if (status) { clauses.push("status=?"); values.push(status); }
    return this.db.prepare(`SELECT * FROM test_cases WHERE ${clauses.join(" AND ")} ORDER BY suite,title`).all(...values)
      .map((row) => ({ ...row, metadata: parsed(row.metadata_json, {}), metadata_json: undefined }));
  }

  getTest(runId, testId) {
    const row = this.db.prepare("SELECT * FROM test_cases WHERE run_id=? AND test_id=?").get(runId, testId);
    return row ? { ...row, metadata: parsed(row.metadata_json, {}), metadata_json: undefined } : null;
  }

  getFindings(runId = null, { severity = null, status = null } = {}) {
    const clauses = [];
    const values = [];
    if (runId) { clauses.push("run_id=?"); values.push(runId); }
    if (severity) { clauses.push("severity=?"); values.push(severity); }
    if (status) { clauses.push("status=?"); values.push(status); }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db.prepare(`SELECT * FROM findings ${where} ORDER BY created_at DESC LIMIT 500`).all(...values)
      .map((row) => ({ ...row, reproduction: parsed(row.reproduction_json), evidence: parsed(row.evidence_json), reproduction_json: undefined, evidence_json: undefined }));
  }

  getFinding(findingId) {
    const row = this.db.prepare("SELECT * FROM findings WHERE finding_id=?").get(findingId);
    return row ? { ...row, reproduction: parsed(row.reproduction_json), evidence: parsed(row.evidence_json), reproduction_json: undefined, evidence_json: undefined } : null;
  }

  getArtifacts(runId) {
    return this.db.prepare("SELECT * FROM artifacts WHERE run_id=? ORDER BY created_at").all(runId);
  }

  getArtifact(artifactId) {
    return this.db.prepare("SELECT * FROM artifacts WHERE artifact_id=?").get(artifactId) || null;
  }
}
