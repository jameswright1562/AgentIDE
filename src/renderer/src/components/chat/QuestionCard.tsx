// The card for a question the AI asked (ask_user): pick one of its options or type an answer.
import { useState } from "react";
import { GraduationCap } from "lucide-react";
import type { ChatEntry } from "../../store";
import { answerQuestion } from "../../ai/agent";

// The AI asked a question (ask_user): pick one of its options or type an answer.
export function QuestionCard({
  m,
}: {
  m: Extract<ChatEntry, { role: "question" }>;
}) {
  const [text, setText] = useState("");
  const pending = m.status === "pending";
  const submit = (answer: string) => {
    if (answer.trim()) answerQuestion(m.id, answer.trim());
  };
  return (
    <div className={"msg confirm" + (pending ? " pending" : "")}>
      <div className="confirm-title">
        <GraduationCap size={13} /> {m.question}
      </div>
      {pending ? (
        <>
          {m.options?.length ? (
            <div className="confirm-actions">
              {m.options.map((o) => (
                <button key={o} className="btn small" onClick={() => submit(o)}>
                  {o}
                </button>
              ))}
            </div>
          ) : null}
          <div className="confirm-actions">
            <input
              value={text}
              placeholder="Or type your own answer…"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing)
                  submit(text);
              }}
            />
            <button className="btn small primary" onClick={() => submit(text)}>
              Answer
            </button>
          </div>
        </>
      ) : (
        <div className="confirm-status">
          {m.answer ? `You answered: ${m.answer}` : "No answer"}
        </div>
      )}
    </div>
  );
}
