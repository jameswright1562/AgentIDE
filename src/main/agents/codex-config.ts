// Codex's own settings: where it keeps its files, and the built-in tools and plugins we switch off.
import { readFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";

export const codexHome = () =>
  process.env.CODEX_HOME || join(homedir(), ".codex");

// Codex's own tools (shell, browser, apps…), switched off so it uses AgentIDE's.
export const CODEX_OFF = [
  "shell_tool",
  "unified_exec",
  "apps",
  "browser_use",
  "browser_use_external",
  "computer_use",
  "image_generation",
  "in_app_browser",
  "view_image",
  "sleep_tool",
  "skill_search",
  "tool_suggest",
  "goals",
];

// Your own Codex plugins, switched off for AgentIDE's runs (faster). Your MCP servers stay on:
// Codex loads its own from config.toml and own-mcp.ts adds the opencode and Claude ones.
// Codex's -c paths split on dots, so names lose their quotes.
export function codexOwnExtras(): string[] {
  try {
    const cfg = readFileSync(
      join(codexHome(), "config.toml"),
      "utf8",
    );
    const names = (section: string) =>
      [
        ...cfg.matchAll(
          new RegExp(`^\\[${section}\\.("[^"]+"|[\\w-]+)\\]\\s*$`, "gm"),
        ),
      ]
        .map((m) => m[1].replace(/^"(.*)"$/, "$1"))
        .filter((n) => !n.includes("."));
    return names("plugins").map((n) => `plugins.${n}.enabled=false`);
  } catch {
    return [];
  }
}
