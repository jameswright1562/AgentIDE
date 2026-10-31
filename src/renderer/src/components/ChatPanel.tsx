import { useEffect, useRef } from "react";
import {
  ArrowUp,
  Square,
  Plus,
  X,
  FileText,
  GraduationCap,
} from "lucide-react";
import { useStore, set, rel, saveSettings } from "../store";
import ModelSelect from "./ModelSelect";
import { askTutor, stopChat, newChat } from "../ai/agent";
import Logo from "./Logo";
import { Notes } from "./chat/ChatNotes";
import { ChatHistory } from "./chat/ChatHistory";
import { Empty } from "./chat/EmptyChat";
import { ChatMessage } from "./chat/ChatMessage";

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
        {chat.map((m) => (
          <ChatMessage key={m.id} m={m} busy={busy} />
        ))}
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
