// The card that asks before the AI runs code or edits a file, showing exactly what it will do.
import { Play, PencilLine } from "lucide-react";
import type { ChatEntry } from "../../store";
import { answerConfirm } from "../../ai/agent";
import { CodeBlock } from "../Markdown";

// The AI wants to run code or edit a file: show exactly what, and wait for an answer.
export function ConfirmCard({
  m,
}: {
  m: Extract<ChatEntry, { role: "confirm" }>;
}) {
  const run = m.tool === "run_file" || m.tool === "run_command";
  const pending = m.status === "pending";
  return (
    <div className={"msg confirm" + (pending ? " pending" : "")}>
      <div className="confirm-title">
        {run ? <Play size={13} /> : <PencilLine size={13} />} {m.title}
      </div>
      {m.reason && <div className="confirm-reason">{m.reason}</div>}
      {run ? (
        <CodeBlock code={m.command || ""} lang="shell" actions={false} />
      ) : (
        <div className="confirm-diff">
          {m.before ? (
            <CodeBlock code={m.before} lang={m.lang || ""} actions={false} />
          ) : null}
          {m.before ? <div className="confirm-arrow">becomes</div> : null}
          <CodeBlock code={m.after || ""} lang={m.lang || ""} actions={false} />
        </div>
      )}
      {m.cwd && (
        <div className="confirm-cwd">
          in {m.cwd.replace(/^\/Users\/[^/]+/, "~")}
        </div>
      )}
      {pending ? (
        <div className="confirm-actions">
          <button
            className="btn small primary"
            onClick={() => answerConfirm(m.id, "approved")}
          >
            {run ? "Run" : "Apply edit"}
          </button>
          {m.tool !== "run_command" && (
            <button
              className="btn small"
              onClick={() => answerConfirm(m.id, "session")}
            >
              Always allow until restart
            </button>
          )}
          <button
            className="btn small"
            onClick={() => answerConfirm(m.id, "denied")}
          >
            Skip
          </button>
        </div>
      ) : (
        <div className="confirm-status">
          {m.status === "denied"
            ? "Skipped"
            : m.status === "session"
              ? "Allowed until restart"
              : "Allowed"}
        </div>
      )}
    </div>
  );
}
