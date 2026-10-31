// The "AgentIDE Tutor" Output channel. How much it says is the `agentide.log.level` setting.
// The shared code (src/core, src/main) logs through src/core/log.ts and never sees `vscode`;
// this file plugs the channel in as the place those lines go.
import * as vscode from "vscode";
import { LEVELS, setLogLevel, setLogSink } from "../../src/core/log";

export class TutorLog implements vscode.Disposable {
  readonly channel = vscode.window.createOutputChannel("AgentIDE Tutor");
  private last = "";

  constructor() {
    setLogSink((level, scope, message) => {
      const t = new Date().toISOString().slice(11, 23); // HH:MM:SS.mmm
      this.channel.appendLine(
        `${t} ${level.toUpperCase().padEnd(5)} [${scope}] ${message}`,
      );
    });
    this.apply();
  }

  // Read the setting (called at start and whenever settings change).
  apply(): void {
    const level =
      vscode.workspace.getConfiguration("agentide").get<string>("log.level") ??
      "info";
    if (level === this.last) return;
    this.last = level;
    setLogLevel(level);
    // Always say what the level is, even when it is "off", so the channel is never confusingly empty.
    this.channel.appendLine(
      `--- log level: ${level} (change it with the agentide.log.level setting; one of ${LEVELS.join(", ")}) ---`,
    );
  }

  show(): void {
    this.channel.show(true);
  }

  dispose(): void {
    setLogSink(undefined);
    this.channel.dispose();
  }
}
