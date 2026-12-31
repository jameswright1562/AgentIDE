// The extension activates and registers its commands; the bundled theme is valid and applied only on request.
import * as assert from "assert";
import * as vscode from "vscode";

import { COMMANDS, executeCommand } from "../../src/commands";
import { api, reset, waitFor } from "./util";
import { readFileSync } from "fs";

import type { TutorApi } from "../../src/extension";

describe("the extension", () => {
  let a: TutorApi;
  before(async () => (a = await api()));
  beforeEach(() => reset(a));
  after(() => reset(a));

  it("activates and registers its commands", async () => {
    assert.ok(
      vscode.extensions.getExtension("JamesWright.agentide-tutor")?.isActive,
    );
    const all = await vscode.commands.getCommands(true);
    for (const c of [
      "agentide.chat.new",
      "agentide.chat.pickModel",
      "agentide.chat.export",
      "agentide.theme.apply",
      "agentide.plan.next",
      "agentide.plan.back",
      "agentide.plan.export",
      "agentide.note.apply",
      "agentide.setApiKey",
      "agentide.chat.focus",
      "agentide.plan.focus",
    ])
      assert.ok(all.includes(c), `missing command ${c}`);
    assert.strictEqual(a.settings.current.chat.providerId, "openai");
    assert.ok(
      a.settings.current.providers.some(
        (x) => x.kind === "claude-subscription",
      ),
    );
  });

  it("bundles a valid theme and applies it only on request", async () => {
    const extension = vscode.extensions.getExtension(
      "JamesWright.agentide-tutor",
    )!;
    const contribution = extension.packageJSON.contributes.themes.find(
      (t: { id: string }) => t.id === "AgentIDE Midnight",
    );
    assert.strictEqual(contribution.label, "AgentIDE Midnight");
    assert.strictEqual(contribution.uiTheme, "vs-dark");
    const theme = JSON.parse(
      readFileSync(
        vscode.Uri.joinPath(extension.extensionUri, contribution.path).fsPath,
        "utf8",
      ),
    );
    assert.strictEqual(theme.colors["editor.background"], "#0f131b");
    assert.strictEqual(theme.colors["sideBar.background"], "#11151e");
    assert.strictEqual(theme.colors["charts.purple"], "#c792ea");
    assert.ok(theme.semanticHighlighting);
    assert.ok(theme.tokenColors.length > 10);
    for (const color of Object.values(theme.colors))
      assert.match(String(color), /^#[\da-f]{6}([\da-f]{2})?$/i);
    const config = vscode.workspace.getConfiguration("workbench");
    const previous = config.inspect<string>("colorTheme")?.globalValue;
    assert.notStrictEqual(
      config.get("colorTheme"),
      "AgentIDE Midnight",
      "activation must not replace the current theme",
    );
    try {
      await executeCommand(COMMANDS.themeApply);
      await waitFor(
        () =>
          vscode.workspace.getConfiguration("workbench").get("colorTheme") ===
          "AgentIDE Midnight",
        "the bundled theme to be selected",
      );
    } finally {
      await config.update(
        "colorTheme",
        previous,
        vscode.ConfigurationTarget.Global,
      );
    }
  });
});
