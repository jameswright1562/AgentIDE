import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Square,
  Plus,
  X,
  Wrench,
  AlertTriangle,
  StickyNote,
  FileText,
  GraduationCap,
  History,
  Play,
  PencilLine,
  Scissors,
  Trash2,
} from "lucide-react";
import {
  useStore,
  set,
  rel,
  basename,
  saveSettings,
  type ChatEntry,
  noteVisible,
} from "../store";
import ModelSelect from "./ModelSelect";
import {
  askTutor,
  stopChat,
  newChat,
  answerConfirm,
  answerQuestion,
  deleteChat,
} from "../ai/agent";
import { switchChat } from "../ai/chats";
import { CodeBlock } from "./Markdown";
import { goToNote, kindMeta } from "../editor/annotations";
import { openFile } from "../editor/workspace";
import Markdown from "./Markdown";
import Logo from "./Logo";

function Notes() {
  const all = useStore((s) => s.annotations);
  const plan = useStore((s) => s.plan);
  const notes = all.filter((a) => noteVisible(a, plan));
  if (!notes.length) return null;
  return (
    <div className="chat-notes">
      <div className="chat-notes-head">
        <StickyNote size={13} /> {notes.length} note
        {notes.length > 1 ? "s" : ""} on your code
      </div>
      {notes.map((n) => (
        <button
          key={n.id}
          onClick={() => goToNote(n)}
          style={{ ["--note" as string]: kindMeta[n.kind].color }}
        >
          <i />
          <span className="t">{n.title}</span>
          <span className="w">
            {basename(n.path)}:{n.startLine}
          </span>
        </button>
      ))}
    </div>
  );
}

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
};

// Past chats for this project.
function ChatHistory() {
  const [open, setOpen] = useState(false);
  const list = useStore((s) => s.chatList);
  const current = useStore((s) => s.chatId);
  const busy = useStore((s) => s.chatBusy);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) =>
      !(e.target as HTMLElement).closest(".chat-history") && setOpen(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <div className="chat-history">
      <button
        title="Past chats"
        className={open ? "on" : ""}
        onClick={() => setOpen(!open)}
      >
        <History size={15} />
      </button>
      {open && (
        <div className="chat-history-menu">
          <div className="chat-history-head">Chats in this project</div>
          {list.length === 0 && (
            <div className="chat-history-empty">No saved chats yet.</div>
          )}
          {list.map((c) => (
            <div
              key={c.id}
              className={
                "chat-history-item" + (c.id === current ? " current" : "")
              }
              onClick={() => {
                if (busy) return;
                switchChat(c.id);
                setOpen(false);
              }}
            >
              <span className="t">{c.title}</span>
              <span className="when">{ago(c.updatedAt)}</span>
              <button
                title="Delete chat"
                onClick={(e) => {
                  e.stopPropagation();
                  if (confirm(`Delete “${c.title}”?`)) deleteChat(c.id);
                }}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// The AI wants to run code or edit a file: show exactly what, and wait for an answer.
function ConfirmCard({ m }: { m: Extract<ChatEntry, { role: "confirm" }> }) {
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

// The AI asked a question (ask_user): pick one of its options or type an answer.
function QuestionCard({ m }: { m: Extract<ChatEntry, { role: "question" }> }) {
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

function Empty() {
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

export default function ChatPanel() {
  const chat = useStore((s) => s.chat);
  const busy = useStore((s) => s.chatBusy);
  const draft = useStore((s) => s.chatDraft);
  const settings = useStore((s) => s.settings);
  const active = useStore((s) => s.activePath);
  const cursor = useStore((s) => s.cursor);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [chat]);

  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(220, el.scrollHeight) + "px";
  }, [draft]);

  const send = () => {
    if (!draft.trim() || busy) return;
    const text = draft;
    set({ chatDraft: "" });
    stick.current = true;
    askTutor(text);
  };

  return (
    <div className="chat">
      <div className="chat-header">
        <span className="chat-title">
          {settings?.learning.enabled ? (
            <GraduationCap size={15} />
          ) : (
            <Logo size={15} />
          )}
          {settings?.learning.enabled ? "AI Tutor" : "AI Assistant"}
        </span>
        {settings && (
          <ModelSelect
            variant="pill"
            title="Switch the tutor's model"
            providers={settings.providers.filter(
              (p) => p.kind !== "llamacpp-fim",
            )}
            providerId={settings.chat.providerId}
            model={settings.chat.model}
            onChange={(providerId, model) =>
              saveSettings({ chat: { ...settings.chat, providerId, model } })
            }
          />
        )}
        <div className="chat-header-actions">
          <ChatHistory />
          <button title="New chat" onClick={newChat}>
            <Plus size={15} />
          </button>
          <button
            title="Close (⌘L)"
            onClick={() => set({ chatVisible: false })}
          >
            <X size={15} />
          </button>
        </div>
      </div>
      <Notes />
      <div
        className="chat-list"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {chat.length === 0 && <Empty />}
        {chat.map((m) => {
          if (m.role === "user")
            return (
              <div key={m.id} className="msg user">
                <div className="bubble">{m.content}</div>
                {m.context && <div className="msg-ctx">@ {m.context}</div>}
              </div>
            );
          if (m.role === "assistant")
            return (
              <div
                key={m.id}
                className={"msg assistant" + (m.streaming ? " streaming" : "")}
              >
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
                key={m.id}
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
          if (m.role === "confirm") return <ConfirmCard key={m.id} m={m} />;
          if (m.role === "question") return <QuestionCard key={m.id} m={m} />;
          if (m.role === "notice")
            return (
              <div key={m.id} className="msg notice">
                <Scissors size={14} />
                <div>
                  <p>{m.content}</p>
                  <div className="notice-actions">
                    <button
                      className="btn small primary"
                      disabled={busy}
                      onClick={() =>
                        askTutor("Continue exactly where you stopped.")
                      }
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
            <div key={m.id} className="msg error">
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
        })}
      </div>
      <div className="chat-input-wrap">
        {active && (
          <div className="chat-context">
            <FileText size={11} /> {rel(active)}
            {cursor.selection > 0
              ? ` · ${cursor.selection} chars selected`
              : ` · line ${cursor.line}`}
          </div>
        )}
        <div className="chat-input">
          <textarea
            id="chat-input"
            ref={input}
            rows={1}
            value={draft}
            placeholder={
              settings?.learning.enabled
                ? "Ask your tutor… (Enter to send)"
                : "Ask about your code… (Enter to send)"
            }
            onChange={(e) => set({ chatDraft: e.target.value })}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                send();
              }
            }}
          />
          {busy ? (
            <button className="send stop" title="Stop" onClick={stopChat}>
              <Square size={12} fill="currentColor" />
            </button>
          ) : (
            <button
              className="send"
              title="Send"
              disabled={!draft.trim()}
              onClick={send}
            >
              <ArrowUp size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
