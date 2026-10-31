// Guided plans in VS Code: a tree of the steps (grouped by phase), a status bar item for the
// current step, and the commands that walk through them. The plan logic is src/core/plan.ts.
import * as vscode from "vscode";

import { COMMANDS, executeCommand } from "./commands";
import type { Plan, PlanStep } from "../../src/core/types";
import {
  activatePlan,
  deletePlan,
  finishAndNext,
  goToStep,
  planFilePath,
  planMarkdown,
  planPrompts,
  stepNotes,
} from "../../src/core/plan";

import type { ExtStore } from "./store";
import type { VsHost } from "./host";
import { basename } from "path";
import { rel } from "../../src/core/paths";

type Node =
  | { kind: "plan"; plan: Plan }
  | { kind: "phase"; planId: string; name: string; steps: number[] }
  | { kind: "step"; planId: string; index: number }
  | {
      kind: "detail";
      label: string;
      icon: string;
      tooltip?: string;
      file?: string;
    };

export class PlanTree
  implements vscode.TreeDataProvider<Node>, vscode.Disposable
{
  private changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private status: vscode.StatusBarItem;
  private disposables: vscode.Disposable[] = [];
  private tree: vscode.TreeView<Node>;

  constructor(
    private host: VsHost,
    private store: ExtStore,
    private actions: { ask(text: string): void; draft(text: string): void },
    private busy: () => boolean = () => false,
  ) {
    this.status = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Left,
      50,
    );
    this.status.command = COMMANDS.planFocus;
    this.tree = vscode.window.createTreeView("agentide.plan", {
      treeDataProvider: this,
      showCollapseAll: false,
    });
    this.disposables.push(
      this.status,
      this.tree,
      this.changed,
      store.onPlan.event(() => this.refresh()),
      store.onNotes.event(() => this.changed.fire()),
    );
    void executeCommand(
      COMMANDS.setContext,
      "agentide.hasPlan",
      !!store.plan(),
    );
    this.refresh();
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  private refresh(): void {
    const plan = this.store.plan();
    void executeCommand(COMMANDS.setContext, "agentide.hasPlan", !!plan);
    this.tree.description = plan
      ? `${plan.steps.filter((s) => s.status === "done").length} of ${plan.steps.length} done`
      : undefined;
    this.tree.message = plan
      ? `${plan.title}${plan.steps.every((s) => s.status === "done") ? " — Complete" : ""}`
      : undefined;
    if (plan?.steps[plan.current]) {
      this.status.text = `$(checklist) Step ${plan.current + 1}/${plan.steps.length}: ${plan.steps[plan.current].title}`;
      this.status.tooltip = `${plan.title}: click to open the plan`;
      this.status.show();
    } else this.status.hide();
    this.changed.fire();
  }

  // --- the tree

  getChildren(node?: Node): Node[] {
    if (!node)
      return this.store
        .planState()
        .plans.map((plan) => ({ kind: "plan", plan }));
    const plan = this.store.plan();
    if (!plan) return [];
    if (node.kind === "plan") {
      if (node.plan.id !== plan.id) return [];
      const hasPhases = plan.steps.some((s) => s.phase);
      if (!hasPhases)
        return plan.steps.map((_, index) => ({
          kind: "step" as const,
          planId: plan.id,
          index,
        }));
      const groups: { name: string; steps: number[] }[] = [];
      plan.steps.forEach((s, i) => {
        const name = s.phase || "Steps";
        const last = groups[groups.length - 1];
        if (last && last.name === name) last.steps.push(i);
        else groups.push({ name, steps: [i] });
      });
      return groups.map((g) => ({
        kind: "phase" as const,
        planId: plan.id,
        ...g,
      }));
    }
    if (
      (node.kind === "phase" || node.kind === "step") &&
      node.planId !== plan.id
    )
      return [];
    if (node.kind === "phase")
      return node.steps.map((index) => ({
        kind: "step" as const,
        planId: plan.id,
        index,
      }));
    if (node.kind === "step" && node.index === plan.current)
      return this.details(plan, plan.steps[node.index]);
    return [];
  }

  private details(plan: Plan, s: PlanStep): Node[] {
    const out: Node[] = [];
    if (s.goal)
      out.push({
        kind: "detail",
        label: s.goal,
        icon: "info",
        tooltip: s.details || s.goal,
      });
    if (s.details)
      out.push({
        kind: "detail",
        label: "What to do",
        icon: "book",
        tooltip: s.details,
      });
    if (s.verify)
      out.push({
        kind: "detail",
        label: `Done when: ${s.verify}`,
        icon: "target",
      });
    for (const f of s.files)
      out.push({
        kind: "detail",
        label: rel(this.host.folders(), f),
        icon: "file",
        file: f,
      });
    return out;
  }

  getTreeItem(node: Node): vscode.TreeItem {
    const plan = this.store.plan()!;
    if (node.kind === "phase") {
      const item = new vscode.TreeItem(
        node.name,
        vscode.TreeItemCollapsibleState.Expanded,
      );
      item.iconPath = new vscode.ThemeIcon("folder");
      item.contextValue = "phase";
      item.id = `phase:${node.planId}:${node.steps[0]}`;
      return item;
    }
    if (node.kind === "detail") {
      const item = new vscode.TreeItem(
        node.label,
        vscode.TreeItemCollapsibleState.None,
      );
      item.iconPath = new vscode.ThemeIcon(node.icon);
      if (node.tooltip) item.tooltip = new vscode.MarkdownString(node.tooltip);
      else item.tooltip = node.label;
      if (node.file)
        item.command = {
          command: COMMANDS.planOpenFile,
          title: "Open",
          arguments: [node.file],
        };
      return item;
    }
    if (node.kind === "plan") {
      const active = node.plan.id === plan?.id;
      const item = new vscode.TreeItem(
        node.plan.title,
        active
          ? vscode.TreeItemCollapsibleState.Expanded
          : vscode.TreeItemCollapsibleState.None,
      );
      item.id = "plan:" + node.plan.id;
      item.description = active ? "Active" : "Select to activate";
      item.iconPath = new vscode.ThemeIcon(
        active ? "checklist" : "list-unordered",
      );
      item.command = {
        command: COMMANDS.planActivate,
        title: "Activate plan",
        arguments: [node.plan.id],
      };
      return item;
    }
    if (node.planId !== plan?.id || !plan.steps[node.index])
      return new vscode.TreeItem("Unavailable step");
    const s = plan.steps[node.index];
    const current = node.index === plan.current;
    const item = new vscode.TreeItem(
      `${node.index + 1}. ${s.title}`,
      current
        ? vscode.TreeItemCollapsibleState.Expanded
        : vscode.TreeItemCollapsibleState.None,
    );
    const notes = this.store
      .notes()
      .filter((a) => a.stepId === s.id && a.status === "open").length;
    item.description = [
      notes ? `${notes} note${notes > 1 ? "s" : ""}` : "",
      s.optional ? "optional" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    item.iconPath =
      s.status === "done"
        ? new vscode.ThemeIcon(
            "pass-filled",
            new vscode.ThemeColor("testing.iconPassed"),
          )
        : current
          ? new vscode.ThemeIcon(
              "arrow-circle-right",
              new vscode.ThemeColor("charts.blue"),
            )
          : new vscode.ThemeIcon("circle-large-outline");
    item.contextValue = `step${current ? ";current" : ""}${s.status === "done" ? ";done" : ""}`;
    item.tooltip = new vscode.MarkdownString(
      `**${s.title}**\n\n${s.goal ? s.goal + "\n\n" : ""}${s.details}${s.verify ? `\n\n**Done when:** ${s.verify}` : ""}`,
    );
    item.id = `step:${node.planId}:${s.id}`;
    item.command = {
      command: COMMANDS.planGoToStep,
      title: "Go to step",
      arguments: [node.index, node.planId],
    };
    return item;
  }

  getParent(): undefined {
    return undefined;
  }

  // --- commands

  private plan(): Plan | null {
    const plan = this.store.plan();
    if (!plan)
      void vscode.window.showInformationMessage(
        "There is no plan yet. Ask the tutor to make one.",
      );
    return plan;
  }

  activate(id: string): void {
    if (!this.busy()) activatePlan(this.host, id);
  }

  go = async (index: number, planId?: string): Promise<void> => {
    if (
      this.busy() ||
      (planId !== undefined && planId !== this.store.plan()?.id)
    )
      return;
    await goToStep(this.host, index);
  };
  next = async (): Promise<void> => {
    if (!this.busy()) await finishAndNext(this.host);
  };
  back = () => {
    if (this.busy()) return;
    const plan = this.store.plan();
    return plan ? goToStep(this.host, plan.current - 1) : undefined;
  };

  showMe(): void {
    const plan = this.plan();
    if (!plan) return;
    const step = plan.steps[plan.current];
    this.actions.ask(
      stepNotes(this.host, step).length
        ? planPrompts.explain(plan.current, step)
        : planPrompts.showMe(plan.current, step),
    );
  }

  check(): void {
    const plan = this.plan();
    if (plan)
      this.actions.ask(
        planPrompts.check(plan.current, plan.steps[plan.current]),
      );
  }

  make(): void {
    this.actions.draft(planPrompts.make);
  }

  async export(): Promise<string | undefined> {
    const plan = this.plan();
    const root = this.host.folders()[0]?.path;
    if (!plan || !root) return undefined;
    const path = planFilePath(plan, root);
    if (await this.host.exists(path)) {
      const ok = await vscode.window.showWarningMessage(
        `${rel(this.host.folders(), path)} already exists. Overwrite it?`,
        { modal: true },
        "Overwrite",
      );
      if (ok !== "Overwrite") return undefined;
    }
    await vscode.workspace.fs.writeFile(
      vscode.Uri.file(path),
      Buffer.from(
        planMarkdown(plan, this.store.notes(), this.host.folders()),
        "utf8",
      ),
    );
    await this.host.openFile(path);
    this.host.toast(`Saved ${basename(path)}`);
    return path;
  }

  async delete(): Promise<void> {
    if (this.busy()) return;
    const plan = this.store.plan();
    if (!plan) return;
    const ok = await vscode.window.showWarningMessage(
      `Delete the plan “${plan.title}” and its notes?`,
      { modal: true },
      "Delete",
    );
    if (ok === "Delete" && !this.busy() && this.store.plan()?.id === plan.id)
      deletePlan(this.host);
  }
}
