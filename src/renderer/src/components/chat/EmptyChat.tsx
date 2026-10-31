// What an empty chat shows: a greeting and a few suggested questions to start with.
import { useStore } from "../../store";
import { askTutor } from "../../ai/agent";
import Logo from "../Logo";

export function Empty() {
  const L = useStore((s) => s.settings?.learning);
  const suggestions = L?.enabled
    ? [
        `What's the difference between let and var in ${L.language}?`,
        "Why does my code not compile? Show me where to fix it.",
        "Check my exercises in this file",
        `Give me my next ${L.language} lesson`,
      ]
    : [
        "Explain this file",
        "Find bugs in this file and leave notes",
        "Write unit tests for this file",
        "How can I make this code more idiomatic?",
      ];
  return (
    <div className="chat-empty">
      <Logo size={40} />
      <h3>{L?.enabled ? `Your ${L.language} tutor` : "AI assistant"}</h3>
      <p>
        Ask anything. I'll open the right file and leave notes on the exact
        lines to change.
      </p>
      <div className="chat-suggestions">
        {suggestions.map((s) => (
          <button key={s} onClick={() => askTutor(s)}>
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}
