// The models each subscription offers: a fixed Claude list, and Codex's from its local cache.
import { readFileSync } from "fs";
import { join } from "path";
import { codexHome } from "./codex-config";
import type { SubKind } from "./types";

const CLAUDE_MODELS = [
  "sonnet",
  "opus",
  "haiku",
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "claude-haiku-5-5",
  "claude-fable-5-1",
];

export function subModels(kind: SubKind): string[] {
  if (kind === "claude-subscription") return CLAUDE_MODELS;
  // Codex keeps the list your account can use in a local cache.
  const home = codexHome();
  let models: string[] = [];
  try {
    const cache = JSON.parse(
      readFileSync(join(home, "models_cache.json"), "utf8"),
    );
    models = (cache.models || [])
      .filter((m: any) => m.visibility !== "hide")
      .map((m: any) => m.slug || m.id)
      .filter(Boolean);
  } catch {
    /* no cache yet */
  }
  try {
    const def = readFileSync(join(home, "config.toml"), "utf8").match(
      /^model\s*=\s*"([^"]+)"/m,
    )?.[1];
    if (def) models = [def, ...models.filter((m) => m !== def)];
  } catch {
    /* no config */
  }
  return models;
}
