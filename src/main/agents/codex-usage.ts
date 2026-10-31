// What Codex says a turn used: the model's context size and the last call's tokens, from its local files.
import {
  closeSync,
  fstatSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
} from "fs";
import { join } from "path";
import { codexHome } from "./codex-config";

// The model's context size in tokens, when Codex's local model cache says (it may not).
export function codexWindow(model: string | undefined): number | undefined {
  try {
    const home = codexHome();
    const cache = JSON.parse(
      readFileSync(join(home, "models_cache.json"), "utf8"),
    );
    const slug =
      model ??
      readFileSync(join(home, "config.toml"), "utf8").match(
        /^model\s*=\s*"([^"]+)"/m,
      )?.[1];
    const m = (cache.models || []).find((x: any) => (x.slug || x.id) === slug);
    const w = Number(m?.context_window ?? m?.max_context_window);
    return w > 0 ? w : undefined;
  } catch {
    return undefined;
  }
}

// The end of a file (a Codex session log can grow to many MB).
function readTail(path: string, bytes: number): string {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    return buf.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

// Codex's session log (sessions/YYYY/MM/DD/rollout-…-<thread id>.jsonl) records each model call's
// tokens. The last call's prompt is what the context holds now; turn.completed adds up every call
// in the turn (and, on a resumed thread, every turn), which overstates it.
export function codexLastCall(
  threadId: string | null | undefined,
):
  | {
      input: number;
      cached: number;
      output: number;
      window?: number;
      total: { input: number; output: number }; // the whole thread so far
    }
  | undefined {
  if (!threadId) return undefined;
  const root = join(codexHome(), "sessions");
  const newest = (dir: string, n: number) =>
    readdirSync(dir)
      .filter((d) => /^\d+$/.test(d))
      .sort()
      .reverse()
      .slice(0, n)
      .map((d) => join(dir, d));
  try {
    // a resumed thread's log stays in the folder of the day it began
    const days = newest(root, 2)
      .flatMap((y) => newest(y, 3))
      .flatMap((m) => newest(m, 31))
      .sort()
      .reverse()
      .slice(0, 21);
    for (const dir of days) {
      const file = readdirSync(dir).find((n) => n.endsWith(`${threadId}.jsonl`));
      if (!file) continue;
      const lines = readTail(join(dir, file), 512 * 1024).split("\n").reverse();
      for (const line of lines) {
        if (!line.includes('"token_count"')) continue;
        try {
          const info = JSON.parse(line).payload?.info;
          const u = info?.last_token_usage;
          if (!u) continue;
          const t = info.total_token_usage ?? u;
          return {
            input: Number(u.input_tokens) || 0,
            cached: Number(u.cached_input_tokens) || 0,
            output: Number(u.output_tokens) || 0,
            window: Number(info.model_context_window) || undefined,
            total: {
              input: Number(t.input_tokens) || 0,
              output: Number(t.output_tokens) || 0,
            },
          };
        } catch {
          /* a line cut off by the tail */
        }
      }
    }
  } catch {
    /* no session log: use the turn's totals */
  }
  return undefined;
}
