// Several saved plans: switching, deleting only the active one, blocking changes during a turn, migrating legacy state.
import * as assert from "assert";
import * as vscode from "vscode";

import { COMMANDS, executeCommand } from "../../src/commands";
import { api, note, reset } from "./util";

import type { TutorApi } from "../../src/extension";

describe("the extension", () => {
  let a: TutorApi;
  before(async () => (a = await api()));
  beforeEach(() => reset(a));
  after(() => reset(a));

  describe("multiple saved plans", () => {
    it("switches progress and same-range notes independently; deletes only the active plan", async () => {
      const { deletePlan } = await import("../../../src/core/plan");
      const make = async (title: string) => {
        await a.runTool("create_plan", {
          title,
          summary: "",
          steps: [{ title: "One" }, { title: "Two" }],
        });
        await a.runTool("annotate_code", { ...note, title, step: 1 });
        return a.store.plan()!;
      };
      const first = await make("First");
      await executeCommand(COMMANDS.planNext);
      const second = await make("Second");
      assert.strictEqual(
        a.store.notes().filter((n) => n.status === "open").length,
        2,
      );
      assert.deepStrictEqual(
        a.notes.describe().map((n) => n.label),
        ["Second"],
      );
      const roots = a.plan.getChildren();
      assert.strictEqual(roots.length, 2);
      const secondStep = a.plan.getChildren(roots[1])[0] as any;
      await executeCommand(COMMANDS.planActivate, first.id);
      assert.strictEqual(a.store.plan()?.current, 1);
      assert.strictEqual(a.store.plan()?.steps[0].status, "done");
      await executeCommand(COMMANDS.planGoToStep, 0, second.id);
      assert.strictEqual(
        a.store.plan()?.current,
        1,
        "stale step commands must be ignored",
      );
      await executeCommand(COMMANDS.planActivate, "missing");
      assert.strictEqual(a.store.plan()?.id, first.id);
      assert.deepStrictEqual(a.plan.getChildren(secondStep), []);
      await executeCommand(COMMANDS.planBack);
      assert.deepStrictEqual(
        a.notes.describe().map((n) => n.label),
        ["First"],
      );
      await executeCommand(COMMANDS.planActivate, second.id);
      await a.runTool("annotate_code", {
        ...note,
        title: "Replacement",
        step: 1,
      });
      assert.strictEqual(
        a.store.notes().filter((n) => n.status === "open").length,
        2,
      );
      deletePlan(a.host);
      assert.strictEqual(a.store.plan()?.id, first.id);
      assert.deepStrictEqual(
        a.store
          .notes()
          .filter((n) => n.status === "open")
          .map((n) => n.title),
        ["First"],
      );
      deletePlan(a.host);
      assert.deepStrictEqual(a.store.planState(), {
        plans: [],
        activePlanId: null,
      });
    });

    it("blocks user plan changes during a tutor turn", async () => {
      await a.runTool("create_plan", {
        title: "First",
        steps: [{ title: "One" }, { title: "Two" }],
      });
      const first = a.store.plan()!;
      await a.runTool("create_plan", {
        title: "Second",
        steps: [{ title: "One" }, { title: "Two" }],
      });
      const second = a.store.plan()!;
      a.chat.setBusy(true);
      try {
        await executeCommand(COMMANDS.planActivate, first.id);
        await executeCommand(COMMANDS.planNext);
        await executeCommand(COMMANDS.planGoToStep, 1);
        await executeCommand(COMMANDS.planDelete);
        assert.strictEqual(a.store.plan()?.id, second.id);
        assert.strictEqual(a.store.plan()?.current, 0);
        assert.strictEqual(a.store.plan()?.steps[0].status, "todo");
        assert.strictEqual(a.store.planState().plans.length, 2);
      } finally {
        a.chat.setBusy(false);
      }
    });

    it("migrates legacy state, persists selection and never resurrects a deleted plan", async () => {
      const { ExtStore } = await import("../../src/store");
      await a.runTool("create_plan", {
        title: "Legacy",
        steps: [{ title: "One" }],
      });
      await a.runTool("annotate_code", { ...note, step: 1 });
      const legacy = a.store.plan()!;
      const notes = a.store.notes();
      const values = new Map<string, unknown>([
        ["agentide.plan", legacy],
        ["agentide.notes", notes],
      ]);
      const state: vscode.Memento = {
        keys: () => [...values.keys()],
        get: ((key: string, fallback?: unknown) =>
          values.has(key)
            ? values.get(key)
            : fallback) as vscode.Memento["get"],
        update: async (key, value) => {
          values.set(key, value);
        },
      };
      const store = new ExtStore(state);
      assert.deepStrictEqual(store.plan(), legacy);
      assert.deepStrictEqual(store.notes(), notes);
      const second = { ...legacy, id: "second", title: "Second" };
      store.setPlan(second);
      store.setPlan({
        ...legacy,
        steps: legacy.steps.map((step) => ({
          ...step,
          status: "done" as const,
        })),
      });
      const again = new ExtStore(state);
      assert.strictEqual(again.planState().plans.length, 2);
      assert.strictEqual(again.plan()?.id, legacy.id);
      assert.strictEqual(again.plan()?.steps[0].status, "done");
      again.setPlan(null);
      assert.deepStrictEqual(new ExtStore(state).planState(), {
        plans: [],
        activePlanId: null,
      });
    });
  });
});
