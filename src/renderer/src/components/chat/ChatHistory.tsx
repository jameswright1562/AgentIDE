// The past-chats menu in the chat header.
import { useEffect, useState } from "react";
import { History, Trash2 } from "lucide-react";
import { useStore } from "../../store";
import { deleteChat } from "../../ai/agent";
import { switchChat } from "../../ai/chats";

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
export function ChatHistory() {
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
