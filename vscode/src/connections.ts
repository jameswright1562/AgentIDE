// The Connections screen: an editor tab with a card per MCP server (Figma, Jira & Confluence, your
// own), where you connect, sign in, choose what needs your OK, and see each server's tools.
import * as vscode from "vscode";
import { randomBytes } from "crypto";

import type { McpServer } from "../../src/shared/types";
import { authHeaderKey } from "../../src/main/mcp-client";
import {
  PRESETS,
  foundServers,
  freshId,
  savedServers,
  type McpManager,
} from "./mcp";
import type {
  ConnectionsState,
  FromConnections,
  ToConnections,
} from "./protocol";

export class ConnectionsPanel implements vscode.Disposable {
  private static current: ConnectionsPanel | undefined;
  private panel: vscode.WebviewPanel;
  private disposables: vscode.Disposable[] = [];
  ready = 0; // times the page said it was ready (tests)

  static show(
    ctx: vscode.ExtensionContext,
    mcp: McpManager,
    ask: (text: string) => void,
  ): ConnectionsPanel {
    if (ConnectionsPanel.current) {
      ConnectionsPanel.current.panel.reveal();
      return ConnectionsPanel.current;
    }
    return (ConnectionsPanel.current = new ConnectionsPanel(ctx, mcp, ask));
  }

  private constructor(
    private ctx: vscode.ExtensionContext,
    private mcp: McpManager,
    private ask: (text: string) => void,
  ) {
    const dist = vscode.Uri.joinPath(ctx.extensionUri, "dist");
    this.panel = vscode.window.createWebviewPanel(
      "agentide.connections",
      "AgentIDE Connections",
      vscode.ViewColumn.Active,
      { enableScripts: true, localResourceRoots: [dist] },
    );
    this.panel.iconPath = vscode.Uri.joinPath(
      ctx.extensionUri,
      "media",
      "icon.png",
    );
    this.panel.webview.html = this.html(dist);
    this.disposables.push(
      this.panel,
      this.panel.webview.onDidReceiveMessage((m: FromConnections) =>
        this.onMessage(m).catch((e) =>
          vscode.window.showErrorMessage(
            `Connections: ${String((e as Error)?.message ?? e)}`,
          ),
        ),
      ),
      this.panel.onDidDispose(() => this.dispose()),
      mcp.onDidChange.event(() => this.post()),
      vscode.workspace.onDidChangeConfiguration(
        (e) => e.affectsConfiguration("agentide.mcp") && this.post(),
      ),
    );
  }

  dispose(): void {
    if (ConnectionsPanel.current === this) ConnectionsPanel.current = undefined;
    const list = this.disposables;
    this.disposables = [];
    list.forEach((d) => d.dispose());
  }

  private html(dist: vscode.Uri): string {
    const w = this.panel.webview;
    const nonce = randomBytes(16).toString("base64");
    const uri = (f: string) => w.asWebviewUri(vscode.Uri.joinPath(dist, f));
    return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${w.cspSource}; font-src ${w.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${uri("codicon.css")}"><link rel="stylesheet" href="${uri("connections.css")}">
<title>AgentIDE Connections</title></head><body><div id="app"></div><script nonce="${nonce}" src="${uri("connections.js")}"></script></body></html>`;
  }

  state(): ConnectionsState {
    const hub = this.mcp.hub;
    const servers = savedServers();
    return {
      servers: servers.map((s) => {
        const st = hub.status(s.id);
        return {
          id: s.id,
          name: s.name,
          preset: s.preset,
          type: s.type,
          where:
            s.type === "http"
              ? (s.url ?? "")
              : [s.command, ...(s.args ?? [])].join(" "),
          auth: s.auth ?? "none",
          ask: s.ask ?? "writes",
          enabled: s.enabled,
          state: s.enabled ? st.state : "off",
          error: st.error,
          tools: st.tools.map((t) => ({
            name: t.name,
            title: t.title,
            description: t.description,
            readOnly: t.readOnly,
          })),
        };
      }),
      presets: PRESETS.map((p) => ({
        preset: p.preset,
        brand: p.brand,
        title: p.title,
        subtitle: p.subtitle,
        help: p.help,
        tokenHelp: p.tokenHelp,
        docs: p.docs,
        examples: p.examples,
        id: p.server.id,
        added: servers.some((s) => s.preset === p.preset),
      })),
      found: foundServers().map(({ name, server }) => ({
        name,
        type: server.type,
        where:
          server.type === "http"
            ? server.url
            : [server.command, ...server.args].join(" "),
      })),
    };
  }

  private post(): void {
    const m: ToConnections = { type: "state", state: this.state() };
    void this.panel.webview.postMessage(m);
  }

  private async onMessage(m: FromConnections): Promise<void> {
    const hub = this.mcp.hub;
    switch (m.type) {
      case "ready":
        this.ready++;
        return this.post();
      case "addPreset": {
        const p = PRESETS.find((x) => x.preset === m.preset);
        if (!p) return;
        const taken = savedServers().map((s) => s.id);
        const server: McpServer = {
          ...p.server,
          id: taken.includes(p.server.id)
            ? freshId(p.server.id, taken)
            : p.server.id,
          preset: p.preset,
          enabled: true,
        };
        await this.mcp.add(server);
        if (m.via === "token") await this.mcp.askForToken(server.id);
        // a browser sign-in goes straight on: that's why you clicked Connect
        else if (server.auth === "oauth") void hub.signIn(server.id);
        return;
      }
      case "addFound": {
        const f = foundServers().find((x) => x.name === m.name);
        if (!f) return;
        const id = freshId(
          m.name,
          savedServers().map((s) => s.id),
        );
        const s = f.server;
        await this.mcp.add(
          s.type === "http"
            ? {
                id,
                name: m.name,
                type: "http",
                url: s.url,
                auth: s.headers?.Authorization ? "bearer" : "none",
                enabled: true,
              }
            : {
                id,
                name: m.name,
                type: "stdio",
                command: s.command,
                args: s.args,
                env: s.env,
                enabled: true,
              },
        );
        if (s.type === "http" && s.headers?.Authorization) {
          await this.ctx.secrets.store(
            authHeaderKey(id),
            s.headers.Authorization,
          );
          await hub.reconnect(id);
        }
        return;
      }
      case "addCustom": {
        const target = m.target.trim();
        if (!target) return;
        const id = freshId(
          m.name || target,
          savedServers().map((s) => s.id),
        );
        const name = m.name.trim() || id;
        if (/^https?:\/\//i.test(target))
          return this.mcp.add({
            id,
            name,
            type: "http",
            url: target,
            auth: "none",
            enabled: true,
          });
        const [command, ...args] =
          target.match(/"[^"]*"|'[^']*'|\S+/g)?.map((a) =>
            a.replace(/^(["'])(.*)\1$/, "$2"),
          ) ?? [];
        return this.mcp.add({
          id,
          name,
          type: "stdio",
          command,
          args,
          enabled: true,
        });
      }
      case "toggle":
        return this.mcp.update(m.id, { enabled: m.enabled });
      case "remove": {
        const s = savedServers().find((x) => x.id === m.id);
        const ok = await vscode.window.showWarningMessage(
          `Remove ${s?.name ?? m.id} from AgentIDE? Its sign-in is forgotten too.`,
          { modal: true },
          "Remove",
        );
        if (ok === "Remove") await this.mcp.remove(m.id);
        return;
      }
      case "signIn": {
        const s = savedServers().find((x) => x.id === m.id);
        if (s && s.auth !== "oauth")
          await this.mcp.update(m.id, { auth: "oauth" });
        return hub.signIn(m.id);
      }
      case "signOut":
        return hub.signOut(m.id);
      case "token":
        await this.mcp.askForToken(m.id);
        return;
      case "reconnect":
        return hub.reconnect(m.id);
      case "setAsk":
        return this.mcp.update(m.id, { ask: m.ask });
      case "openDocs":
        if (/^https:\/\//.test(m.url))
          void vscode.env.openExternal(vscode.Uri.parse(m.url));
        return;
      case "ask":
        return this.ask(m.text);
    }
  }
}
