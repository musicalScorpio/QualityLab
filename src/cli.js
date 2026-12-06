import { access, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { DEFAULT_CONFIG, findConfigFile, loadConfig, resolveReportDir, writeConfig } from "./config.js";
import { discoverApp } from "./discover.js";
import { getManifest, readManifest, writeManifest } from "./manifest.js";
import { prepareManifest, runQuality } from "./runner.js";
import { SUITES } from "./suites/index.js";
import { printResult } from "./report.js";

const HELP = `QualityLab - one automated testing engine for any app

Usage:
  qualitylab <command> [options]

Commands:
  init        Create .qualitylab.json and discover the app
  discover    Re-scan the app and write .qualitylab/app.json
  run         Run the configured suites
  attack      Run only fuzzing and adversarial suites
  list        List suites
  doctor      Check the local setup

Options:
  --project <dir>   Project to test (default: current directory)
  --suites <a,b>    Comma-separated suites for run
  --no-refresh      Reuse .qualitylab/app.json instead of rediscovering
  --force           Overwrite .qualitylab.json on init
  --json            Print the JSON report to stdout
  -h, --help        Show this help
`;

function parseArgs(argv) {
  const args = { _: [], project: process.cwd() };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--project") args.project = argv[++index];
    else if (token === "--suites") args.suites = argv[++index];
    else if (token === "--no-refresh") args.refresh = false;
    else if (token === "--force") args.force = true;
    else if (token === "--json") args.json = true;
    else if (token === "-h" || token === "--help") args.help = true;
    else if (token.startsWith("--")) throw new Error(`Unknown option: ${token}`);
    else args._.push(token);
  }
  return args;
}

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

function formatManifest(manifest) {
  const screens = manifest.web?.screens?.map((screen) => screen.path) ?? [];
  const operations = manifest.api?.operations ?? [];
  const lines = [
    `App: ${manifest.name}`,
    `Project: ${manifest.root}`,
    `Surfaces: ${manifest.surfaces.join(", ") || "none"}`,
    `UI screens: ${screens.length}${screens.length ? ` (${screens.slice(0, 6).join(", ")}${screens.length > 6 ? ", ..." : ""})` : ""}`,
    `API operations: ${operations.length}`,
  ];
  if (manifest.warnings.length) {
    lines.push("Warnings:");
    for (const warning of manifest.warnings) lines.push(`  - ${warning}`);
  }
  return lines.join("\n");
}

async function commandInit(args, log) {
  const projectDir = path.resolve(args.project);
  const existing = await findConfigFile(projectDir);
  if (existing && !args.force) {
    throw new Error(`Config already exists at ${existing} (use --force to overwrite)`);
  }
  const config = {
    ...structuredClone(DEFAULT_CONFIG),
    name: path.basename(projectDir),
  };
  const file = await writeConfig(projectDir, config);
  log(`wrote ${file}`);
  const manifest = await discoverApp(projectDir, config);
  await writeManifest(projectDir, manifest);
  log(`wrote ${path.join(projectDir, ".qualitylab/app.json")}`);
  log("");
  log(formatManifest(manifest));
  log("");
  log("Set web.baseURL and api.baseURL in .qualitylab.json, then run: qualitylab run");
  return 0;
}

async function commandDiscover(args, log) {
  const projectDir = path.resolve(args.project);
  const config = await loadConfig(projectDir);
  const manifest = await getManifest(projectDir, config, { refresh: true });
  log(formatManifest(manifest));
  return 0;
}

async function commandRun(args, log) {
  const projectDir = path.resolve(args.project);
  const config = await loadConfig(projectDir);
  const manifest = await prepareManifest(projectDir, config, { refresh: args.refresh !== false });
  const suiteNames = args.suites
    ? args.suites.split(",").map((name) => name.trim()).filter(Boolean)
    : config.suites;

  const result = await runQuality({ projectDir, config, manifest, suiteNames, log });
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printResult(result);
  }
  return result.status === "failed" ? 1 : 0;
}

async function commandAttack(args, log) {
  return commandRun({ ...args, suites: "fuzzing,adversarial" }, log);
}

function commandList(log) {
  log("Suites:");
  for (const suite of SUITES) {
    const needs = suite.requires || "any surface";
    log(`  ${suite.name.padEnd(15)} ${suite.description} [${needs}]`);
  }
  return 0;
}

async function commandDoctor(args, log) {
  const projectDir = path.resolve(args.project);
  const problems = [];
  const notes = [];

  const major = Number(process.versions.node.split(".")[0]);
  if (major >= 20) notes.push(`node ${process.versions.node}`);
  else problems.push(`Node.js 20+ required (found ${process.versions.node})`);

  let chromiumPath = null;
  try {
    const { chromium } = await import("playwright");
    chromiumPath = chromium.executablePath();
    if (await exists(chromiumPath)) notes.push(`chromium ${chromiumPath}`);
    else problems.push(`Chromium missing; run: npx playwright install chromium`);
  } catch (error) {
    problems.push(`playwright not installed: ${error.message}`);
  }

  for (const dependency of ["@axe-core/playwright", "fast-check"]) {
    try {
      await import(dependency);
      notes.push(dependency);
    } catch {
      problems.push(`missing dependency: ${dependency}`);
    }
  }

  const configFile = await findConfigFile(projectDir);
  if (configFile) notes.push(`config ${configFile}`);
  else problems.push(`no .qualitylab.json in ${projectDir}; run: qualitylab init`);

  let config = null;
  if (configFile) config = await loadConfig(projectDir);
  if (config) {
    if (config.web?.baseURL) notes.push(`web ${config.web.baseURL}`);
    else if ((config.suites || []).some((name) => ["ui", "e2e", "accessibility"].includes(name))) {
      problems.push("web.baseURL is not set");
    }
    if (config.api?.baseURL) notes.push(`api ${config.api.baseURL}`);
  }

  const manifest = await readManifest(projectDir);
  if (manifest) notes.push(`manifest ${manifest.surfaces.join(", ") || "no surfaces"}`);
  else problems.push("no manifest yet; run: qualitylab discover");

  if (config) notes.push(`reports ${resolveReportDir(projectDir, config)}`);

  log("QualityLab doctor");
  for (const note of notes) log(`  ok   ${note}`);
  for (const problem of problems) log(`  FAIL ${problem}`);
  return problems.length ? 1 : 0;
}

export async function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(error.message);
    return 2;
  }

  const command = args._[0] || (args.help ? null : "help");
  const log = (...parts) => console.log(...parts);

  if (!command || args.help || command === "help") {
    console.log(HELP);
    return command || args.help ? 0 : 2;
  }

  try {
    switch (command) {
      case "init":
        return await commandInit(args, log);
      case "discover":
        return await commandDiscover(args, log);
      case "run":
        return await commandRun(args, log);
      case "attack":
        return await commandAttack(args, log);
      case "list":
        return commandList(log);
      case "doctor":
        return await commandDoctor(args, log);
      default:
        console.error(`Unknown command: ${command}\n`);
        console.log(HELP);
        return 2;
    }
  } catch (error) {
    console.error(`Error: ${error.message}`);
    return 1;
  }
}
