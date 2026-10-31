// The strip under the chat header that lists the tutor's open notes; click one to jump to it.
import { StickyNote } from "lucide-react";
import { useStore, basename, noteVisible } from "../../store";
import { goToNote, kindMeta } from "../../editor/annotations";

export function Notes() {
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
