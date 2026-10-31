// The tutor's memory in VS Code: memories about you are kept for every workspace (globalState),
// memories about the project for this workspace only (workspaceState). The Memory view lists them,
// and you can add, edit and delete them. The logic is src/core/memory.ts.
import * as vscode from "vscode";

import { MAX_MEMORY } from "../../src/core/memory";
import { uid, type Memory, type MemoryScope } from "../../src/core/types";

const KEYS: Record<MemoryScope, string> = {
  user: "agentide.memory.user",
  project: "agentide.memory.project",
};

export class MemoryStore {
  readonly onDidChange = new vscode.EventEmitter<void>();

  constructor(private ctx: vscode.ExtensionContext) {}

  private place = (scope: MemoryScope) =>
    scope === "user" ? this.ctx.globalState : this.ctx.workspaceState;

  list(scope: MemoryScope): Memory[] {
    return this.place(scope).get<Memory[]>(KEYS[scope], []);
  }

  async save(scope: MemoryScope, list: Memory[]): Promise<void> {
    await this.place(scope).update(KEYS[scope], list);
    this.onDidChange.fire();
  }
}

export const memoryEnabled = (): boolean =>
  vscode.workspace
    .getConfiguration("agentide")
    .get<boolean>("memory.enabled", true);

export type MemoryNode = { scope: MemoryScope } | { memory: Memory };

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
};

export class MemoryView
  implements vscode.TreeDataProvider<MemoryNode>, vscode.Disposable
{
  private changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private tree: vscode.TreeView<MemoryNode>;
  private disposables: vscode.Disposable[] = [];

  constructor(private store: MemoryStore) {
    this.tree = vscode.window.createTreeView("agentide.memory", {
      treeDataProvider: this,
    });
    this.disposables.push(
      this.tree,
      this.changed,
      store.onDidChange.event(() => this.refresh()),
      vscode.workspace.onDidChangeConfiguration(
        (e) => e.affectsConfiguration("agentide.memory") && this.refresh(),
      ),
    );
    this.refresh();
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  private refresh(): void {
    const n =
      this.store.list("user").length + this.store.list("project").length;
    this.tree.description = n ? `${n}` : undefined;
    this.tree.message = memoryEnabled()
      ? undefined
      : "Memory is off (agentide.memory.enabled).";
    this.changed.fire();
  }

  getChildren(node?: MemoryNode): MemoryNode[] {
    if (!node) {
      const scopes: MemoryScope[] = ["user", "project"];
      return scopes
        .filter((s) => this.store.list(s).length)
        .map((scope) => ({ scope }));
    }
    return "scope" in node
      ? this.store.list(node.scope).map((memory) => ({ memory }))
      : [];
  }

  getTreeItem(node: MemoryNode): vscode.TreeItem {
    if ("scope" in node) {
      const item = new vscode.TreeItem(
        node.scope === "user" ? "About you" : "This project",
        vscode.TreeItemCollapsibleState.Expanded,
      );
      item.iconPath = new vscode.ThemeIcon(
        node.scope === "user" ? "account" : "repo",
      );
      item.description =
        node.scope === "user" ? "every workspace" : "this workspace";
      return item;
    }
    const m = node.memory;
    const item = new vscode.TreeItem(m.text);
    item.id = `memory:${m.id}`;
    item.description = ago(m.updatedAt ?? m.createdAt);
    item.tooltip = new vscode.MarkdownString(
      `${m.text}\n\n_${m.scope === "user" ? "About you" : "About this project"} · saved ${ago(m.updatedAt ?? m.createdAt)} · id ${m.id}_`,
    );
    item.iconPath = new vscode.ThemeIcon("lightbulb");
    item.contextValue = "memory";
    return item;
  }

  // --- commands

  async add(): Promise<void> {
    const text = await vscode.window.showInputBox({
      title: "Something for the tutor to remember",
      prompt:
        "e.g. “I know Python well, so compare things to Python” or “This app uses SwiftData, not Core Data”.",
      validateInput: (v) =>
        v.length > MAX_MEMORY ? `Keep it under ${MAX_MEMORY} characters.` : "",
    });
    if (!text?.trim()) return;
    const scope = await pickScope();
    if (!scope) return;
    await this.store.save(scope, [
      { id: uid(), text: text.trim(), scope, createdAt: Date.now() },
      ...this.store.list(scope),
    ]);
  }

  async edit(node?: MemoryNode): Promise<void> {
    if (!node || !("memory" in node)) return;
    const m = node.memory;
    const text = await vscode.window.showInputBox({
      title: "Edit memory",
      value: m.text,
      validateInput: (v) =>
        v.length > MAX_MEMORY ? `Keep it under ${MAX_MEMORY} characters.` : "",
    });
    if (text === undefined) return;
    const list = this.store.list(m.scope);
    await this.store.save(
      m.scope,
      text.trim()
        ? list.map((x) =>
            x.id === m.id ? { ...x, text: text.trim(), updatedAt: Date.now() } : x,
          )
        : list.filter((x) => x.id !== m.id),
    );
  }

  async delete(node?: MemoryNode): Promise<void> {
    if (!node || !("memory" in node)) return;
    const m = node.memory;
    await this.store.save(
      m.scope,
      this.store.list(m.scope).filter((x) => x.id !== m.id),
    );
  }

  async clear(): Promise<void> {
    const ok = await vscode.window.showWarningMessage(
      "Forget everything the tutor remembers, about you and about this project?",
      { modal: true },
      "Forget all",
    );
    if (ok !== "Forget all") return;
    await this.store.save("user", []);
    await this.store.save("project", []);
  }
}

async function pickScope(): Promise<MemoryScope | undefined> {
  const pick = await vscode.window.showQuickPick(
    [
      {
        label: "$(account) About me",
        description: "remembered in every workspace",
        scope: "user" as const,
      },
      {
        label: "$(repo) About this project",
        description: "only in this workspace",
        scope: "project" as const,
      },
    ],
    { title: "Remember it for…" },
  );
  return pick?.scope;
}
