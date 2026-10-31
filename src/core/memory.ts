// The tutor's memory: short facts it keeps between chats, about you (all projects) or about this
// project. It saves them with the remember tool, they go into every system prompt, and you can see,
// edit and delete them. Pure logic over a Host; where they are stored is the front end's business.
import type { Host } from "./host";
import { uid, type Memory, type MemoryScope } from "./types";

const MAX_IN_PROMPT = 60;
const PROMPT_BUDGET = 6000; // characters
export const MAX_MEMORY = 400; // characters per memory

const same = (a: string, b: string) =>
  a.trim().toLowerCase().replace(/\s+/g, " ") ===
  b.trim().toLowerCase().replace(/\s+/g, " ");

// Save a memory; the same text again just moves it to the top. `replaces` may name a memory in
// either scope; without a scope of its own, the correction keeps the old memory's (else "project").
export async function remember(
  host: Host,
  text: string,
  scope: MemoryScope | undefined,
  replaces?: string,
): Promise<Memory> {
  const mem = host.memory!;
  const clean = text.trim().slice(0, MAX_MEMORY);
  const from = replaces
    ? (["project", "user"] as const).find((s) =>
        mem.list(s).some((m) => m.id === replaces),
      )
    : undefined;
  const old = from && mem.list(from).find((m) => m.id === replaces);
  scope ??= from ?? "project";
  // moved to the other scope: take it out of the one it was in
  if (from && from !== scope)
    await mem.save(
      from,
      mem.list(from).filter((m) => m.id !== replaces),
    );
  const list = mem
    .list(scope)
    .filter((m) => m.id !== replaces && !same(m.text, clean));
  const entry: Memory = {
    id: old?.id ?? uid(),
    text: clean,
    scope,
    createdAt: old?.createdAt ?? Date.now(),
    updatedAt: Date.now(),
  };
  await mem.save(scope, [entry, ...list]);
  return entry;
}

export async function forget(host: Host, id: string): Promise<Memory | null> {
  const mem = host.memory!;
  for (const scope of ["project", "user"] as const) {
    const list = mem.list(scope);
    const found = list.find((m) => m.id === id);
    if (found) {
      await mem.save(
        scope,
        list.filter((m) => m.id !== id),
      );
      return found;
    }
  }
  return null;
}

// The system prompt's "What you remember" section ("" when there is nothing).
export function memoryPrompt(host: Host): string {
  const mem = host.memory;
  if (!mem) return "";
  const all = [...mem.list("project"), ...mem.list("user")];
  const lines: string[] = [];
  let budget = PROMPT_BUDGET;
  for (const m of all.slice(0, MAX_IN_PROMPT)) {
    const line = `- [${m.id}] (${m.scope === "user" ? "about the user" : "this project"}) ${m.text}`;
    if (line.length > budget) break;
    budget -= line.length;
    lines.push(line);
  }
  const more = all.length - lines.length;
  return `## Your memory
Things you chose to remember from earlier chats. Use them, and keep them current:
- Call remember when the user tells you something worth keeping: a preference ("explain with Python comparisons"), a goal, how their project works, or a concept they keep struggling with. Use scope "user" for things about them, "project" for this codebase.
- If a memory is wrong or out of date, call remember with \`replaces\` set to its id, or forget it.
- Never store secrets, keys, passwords or personal data, and don't save one-off details of this chat.
${lines.length ? lines.join("\n") : "(nothing yet)"}${more > 0 ? `\n(${more} older memories not shown)` : ""}`;
}
