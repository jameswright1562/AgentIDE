// What the tutor keeps about the user: memories (remember, forget) and learned concepts (record_concept).
import { forget, remember } from "../memory";
import { uid } from "../types";
import type { ToolHandler } from "./types";

export const learningTools: Record<string, ToolHandler> = {
  remember: async ({ host, a }) => {
    if (!host.memory)
      return {
        ok: false,
        label: "Memory is off",
        result: "Error: memory is not available here.",
      };
    const text = String(a.text ?? "").trim();
    if (!text)
      return {
        ok: false,
        label: "remember: nothing to save",
        result: "Error: text is required.",
      };
    const m = await remember(
      host,
      text,
      a.scope === "user" || a.scope === "project" ? a.scope : undefined,
      a.replaces ? String(a.replaces) : undefined,
    );
    return {
      ok: true,
      label: `Remembered: ${m.text.length > 60 ? m.text.slice(0, 57) + "…" : m.text}`,
      result: `Saved as ${m.id} (${m.scope}).`,
    };
  },
  forget: async ({ host, a }) => {
    const gone = host.memory ? await forget(host, String(a.id ?? "")) : null;
    return gone
      ? { ok: true, label: `Forgot: ${gone.text.slice(0, 60)}`, result: "Deleted." }
      : {
          ok: false,
          label: "No such memory",
          result: "Error: no memory with that id.",
        };
  },
  record_concept: async ({ host, a }) => {
    const s = host.settings();
    const found = s.concepts.find(
      (c) => c.name.toLowerCase() === String(a.name).toLowerCase(),
    );
    const concept = {
      id: found?.id || uid(),
      name: String(a.name),
      summary: String(a.summary || ""),
      language: s.learning.language,
      learnedAt: Date.now(),
      confidence: Math.max(1, Math.min(5, Number(a.confidence) || 3)),
    };
    await host.saveConcepts([
      ...s.concepts.filter((c) => c.id !== concept.id),
      concept,
    ]);
    return {
      ok: true,
      label: `Learned: ${concept.name}`,
      result: "Recorded.",
    };
  },
};
