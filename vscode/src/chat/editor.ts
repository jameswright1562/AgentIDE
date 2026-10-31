// What the chat opens in the editor: an edit card's Compare diff (the file now against the file with
// the tutor's edit applied) and the exported Markdown file.
import * as vscode from "vscode";
import { chatMarkdown, chatTitle } from "../../../src/core/chats";
import type { ChatEntry } from "../../../src/core/types";
import { COMMANDS, executeCommand } from "../commands";
import type { VsHost } from "../host";

// The right-hand side of an edit card's diff: the file as it would be, served from memory.
const PROPOSED = "agentide-proposed";
const proposals = new Map<string, string>();
export const proposedContent: vscode.TextDocumentContentProvider = {
  provideTextDocumentContent: (uri) => proposals.get(uri.query) ?? "",
};
function proposedUri(path: string, id: string, text: string): vscode.Uri {
  proposals.set(id, text);
  if (proposals.size > 20) proposals.delete(proposals.keys().next().value!);
  return vscode.Uri.from({ scheme: PROPOSED, path, query: id });
}
export const proposedScheme = PROPOSED;

// An edit card's Compare: the file now on the left, the file with the tutor's edit on the right.
export async function showDiff(
  host: VsHost,
  entries: ChatEntry[],
  id: string,
): Promise<void> {
  const card = entries.find((e) => e.id === id);
  if (card?.role !== "confirm" || !card.path || card.startLine === undefined)
    return;
  const lines = (await host.readText(card.path)).split("\n");
  const s = card.startLine;
  const e = card.endLine ?? s - 1;
  const after = (card.after ?? "").replace(/\n$/, "").split("\n");
  const proposed = [
    ...lines.slice(0, s - 1),
    ...after,
    ...lines.slice(Math.max(e, s - 1)),
  ].join("\n");
  const right = proposedUri(card.path, id, proposed);
  await executeCommand(
    COMMANDS.diff,
    vscode.Uri.file(card.path),
    right,
    `${card.path.split("/").pop()}: now ↔ with the tutor's edit`,
  );
}

// "Export chat as Markdown": asks where to save, writes the file and opens it.
export async function saveChatAsMarkdown(entries: ChatEntry[]): Promise<void> {
  if (!entries.length) return;
  const markdown = chatMarkdown(entries);
  const slug =
    chatTitle(entries)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "chat";
  const root = vscode.workspace.workspaceFolders?.[0]?.uri;
  const uri = await vscode.window.showSaveDialog({
    title: "Export tutor chat",
    defaultUri: root
      ? vscode.Uri.joinPath(root, `CHAT-${slug}.md`)
      : undefined,
    filters: { Markdown: ["md"] },
  });
  if (uri) {
    await vscode.workspace.fs.writeFile(uri, Buffer.from(markdown, "utf8"));
    await vscode.window.showTextDocument(
      await vscode.workspace.openTextDocument(uri),
    );
  }
}
