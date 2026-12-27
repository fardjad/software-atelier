/**
 * Where the simulation keeps the settings of the agents, so that the browser and the CLI change
 * the same ones. The real settings will be saved with the initiative.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { KnownTools } from "./agent-tools.ts";
import { type AgentSettings, agentSettingsSchema } from "./model.ts";
import { freshKnownTools, freshSettings } from "./simulated-tasks.ts";

const fileSchema = z.object({
  settings: z.record(z.string(), agentSettingsSchema),
  known: z.object({
    skills: z.array(z.string()),
    mcpTools: z.record(z.string(), z.array(z.string())),
  }),
});

export interface SettingsFile {
  readonly settings: Readonly<Record<string, AgentSettings>>;
  readonly known: KnownTools;
}

export const SETTINGS_FILE = "agents-simulation.json";
export const settingsPath = (workspaceDir: string) =>
  join(workspaceDir, ".local", SETTINGS_FILE);

export function readSettings(path: string): SettingsFile {
  const fresh = { settings: freshSettings(), known: freshKnownTools() };
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return fresh;
  }
  try {
    const { settings, known } = fileSchema.parse(JSON.parse(text));
    return { settings: { ...fresh.settings, ...settings }, known };
  } catch {
    // An older version of the simulation wrote it.
    return fresh;
  }
}

export function writeSettings(path: string, content: SettingsFile): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(content, null, 2)}\n`);
  renameSync(temporary, path);
}
