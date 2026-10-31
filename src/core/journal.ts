// The learning journal: what you've learned and what you're working on, as one Markdown file.
// Concepts the tutor recorded, its open notes on your code, what it remembers, and your plans.
import type { Concept } from "../shared/types";
import { rel } from "./paths";
import { kindMeta } from "./notes";
import type { Annotation, Memory, PlanState, WorkspaceFolder } from "./types";

const day = (t: number) =>
  new Date(t).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

export function journalMarkdown(o: {
  concepts: Concept[];
  notes: Annotation[];
  memories: Memory[];
  plans: PlanState;
  folders: WorkspaceFolder[];
  now?: number;
}): string {
  const r = (p: string) => rel(o.folders, p);
  const out = [`# Learning journal`, ``, `_Exported ${day(o.now ?? Date.now())}_`, ``];

  out.push(`## Concepts learned (${o.concepts.length})`, ``);
  if (!o.concepts.length) out.push(`Nothing recorded yet.`, ``);
  const byLanguage = new Map<string, Concept[]>();
  for (const c of [...o.concepts].sort((a, b) => a.learnedAt - b.learnedAt))
    byLanguage.set(c.language, [...(byLanguage.get(c.language) ?? []), c]);
  for (const [language, list] of byLanguage) {
    if (byLanguage.size > 1) out.push(`### ${language}`, ``);
    for (const c of list)
      out.push(
        `- **${c.name}** ${"★".repeat(c.confidence)}${"☆".repeat(5 - c.confidence)} · ${day(c.learnedAt)}  `,
        `  ${c.summary}`,
      );
    out.push(``);
  }

  const open = o.notes.filter((n) => n.status === "open");
  out.push(`## Notes on your code (${open.length})`, ``);
  if (!open.length) out.push(`No open notes.`, ``);
  for (const n of open) {
    out.push(
      `### ${n.title}`,
      ``,
      `\`${r(n.path)}:${n.startLine}\` · ${kindMeta[n.kind].label}`,
      ``,
      n.message.trim(),
      ``,
    );
  }

  out.push(`## What the tutor remembers (${o.memories.length})`, ``);
  if (!o.memories.length) out.push(`Nothing yet.`, ``);
  for (const m of o.memories)
    out.push(`- ${m.text} _(${m.scope === "user" ? "about you" : "this project"})_`);
  if (o.memories.length) out.push(``);

  out.push(`## Plans (${o.plans.plans.length})`, ``);
  if (!o.plans.plans.length) out.push(`No plans yet.`, ``);
  for (const p of o.plans.plans) {
    const done = p.steps.filter((s) => s.status === "done").length;
    out.push(`### ${p.title} — ${done} of ${p.steps.length} steps done`, ``);
    for (const [i, s] of p.steps.entries())
      out.push(`- [${s.status === "done" ? "x" : " "}] ${i + 1}. ${s.title}`);
    out.push(``);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}
