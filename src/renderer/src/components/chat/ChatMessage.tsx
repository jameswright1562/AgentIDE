// One entry in the chat list: a user bubble, an assistant reply, a tool chip, a confirm or
// question card, a cut-off notice, or an error.
import {
  AlertTriangle,
  StickyNote,
  FileText,
  Wrench,
  Scissors,
} from "lucide-react";
import { set, type ChatEntry } from "../../store";
import { askTutor } from "../../ai/agent";
import { openFile } from "../../editor/workspace";
import Markdown from "../Markdown";
import { ConfirmCard } from "./ConfirmCard";
import { QuestionCard } from "./QuestionCard";

export function ChatMessage({ m, busy }: { m: ChatEntry; busy: boolean }) {
  if (m.role === "user")
    return (
      <div className="msg user">
        <div className="bubble">{m.content}</div>
        {m.context && <div className="msg-ctx">@ {m.context}</div>}
      </div>
    );
  if (m.role === "assistant")
    return (
      <div className={"msg assistant" + (m.streaming ? " streaming" : "")}>
        {m.content ? (
          <Markdown text={m.content} />
        ) : m.streaming ? (
          <div className="typing">
            <i />
            <i />
            <i />
          </div>
        ) : null}
      </div>
    );
  if (m.role === "tool")
    return (
      <button
        className={"msg tool" + (m.ok ? "" : " failed")}
        disabled={!m.path}
        onClick={() => m.path && openFile(m.path, { line: m.line })}
      >
        {m.name === "annotate_code" ? (
          <StickyNote size={12} />
        ) : m.name.includes("file") ? (
          <FileText size={12} />
        ) : (
          <Wrench size={12} />
        )}
        <span>{m.label}</span>
      </button>
    );
  if (m.role === "confirm") return <ConfirmCard m={m} />;
  if (m.role === "question") return <QuestionCard m={m} />;
  if (m.role === "notice")
    return (
      <div className="msg notice">
        <Scissors size={14} />
        <div>
          <p>{m.content}</p>
          <div className="notice-actions">
            <button
              className="btn small primary"
              disabled={busy}
              onClick={() => askTutor("Continue exactly where you stopped.")}
            >
              Continue
            </button>
            {m.limit !== "steps" && (
              <button
                className="btn small"
                onClick={() =>
                  set({ overlay: "settings", settingsTab: "models" })
                }
              >
                Raise the limit
              </button>
            )}
          </div>
        </div>
      </div>
    );
  return (
    <div className="msg error">
      <AlertTriangle size={14} />
      <div>
        <Markdown text={m.content} />
        {/HTTP 401|api key|unauthor/i.test(m.content) && (
          <button
            className="btn small"
            onClick={() =>
              set({ overlay: "settings", settingsTab: "providers" })
            }
          >
            Check your API key
          </button>
        )}
      </div>
    </div>
  );
}
