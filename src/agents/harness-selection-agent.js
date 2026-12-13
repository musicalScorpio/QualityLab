import path from "node:path";
import { writeConfig } from "../config.js";
import { redact } from "../tools/secrets.js";

function availableChoices(harnesses) {
  return harnesses.filter((item) => item.available === true);
}

function resolveChoice(value, choices) {
  const normalized = String(value || "").trim().toLowerCase();
  if (["none", "no", "cancel", "keep codex"].includes(normalized)) return null;
  const numeric = Number(normalized);
  if (Number.isInteger(numeric) && numeric >= 1 && numeric <= choices.length) return choices[numeric - 1];
  return choices.find((item) => item.id === normalized || item.name.toLowerCase() === normalized) || undefined;
}

/**
 * Obtain explicit operator permission before QualityLab sends application context
 * to a generation harness other than Codex.
 */
export async function selectGenerationHarness({
  projectDir,
  config,
  harnesses,
  codexDiagnostic,
  interaction,
  persist = writeConfig,
  now = () => new Date().toISOString(),
}) {
  if (!interaction || typeof interaction.ask !== "function") throw new Error("Harness selection requires an interaction adapter");
  const choices = availableChoices(harnesses);
  if (!choices.length) return { config, selected: null, reason: "no-alternative-harness" };

  const menu = choices.map((item, index) => `${index + 1}. ${item.name} (${item.version || "available"})`).join("\n");
  interaction.inform?.(`Codex could not generate. Detected alternative harnesses:\n${menu}`);
  while (true) {
    const answer = await interaction.ask({
      id: "QLI-GENERATION-HARNESS",
      answerKey: "generationHarness",
      phase: "doctor",
      type: "text",
      required: true,
      question: `Which harness may QualityLab test and use? Enter a number or name, or "none" to keep Codex.\n${menu}`,
      reason: "Switching generation harnesses may send the sanitized application model and project copy to a different locally configured provider, so explicit permission is required.",
      defaultValue: null,
    });
    const choice = resolveChoice(answer, choices);
    if (choice === null) {
      config.generation.selection = {
        selected: null,
        permissionGranted: false,
        selectedAt: now(),
        codexDiagnostic: redact(codexDiagnostic || "Codex generation failed").slice(0, 1500),
        alternatives: choices.map((item) => item.id),
      };
      await persist(path.resolve(projectDir), config);
      return { config, selected: null, reason: "operator-declined" };
    }
    if (!choice) {
      interaction.inform?.(`Choose ${choices.map((item) => item.id).join(", ")}, a listed number, or none.`);
      continue;
    }
    config.generation.selection = {
      selected: choice.id,
      permissionGranted: true,
      selectedAt: now(),
      codexDiagnostic: redact(codexDiagnostic || "Codex generation failed").slice(0, 1500),
      alternatives: choices.map((item) => item.id),
    };
    await persist(path.resolve(projectDir), config);
    return { config, selected: choice.id, reason: "operator-approved" };
  }
}
