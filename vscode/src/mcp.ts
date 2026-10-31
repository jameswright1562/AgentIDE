// The tutor's MCP connections in VS Code: the server list lives in the agentide.mcp.servers setting,
// sign-ins and tokens in VS Code's secret storage, and the connections themselves in McpHub
// (src/main/mcp-client.ts). This also hands their tools to the tutor (Host.mcp).
import * as vscode from "vscode";

import { McpHub, authHeaderKey } from "../../src/main/mcp-client";
import type { McpServer } from "../../src/shared/types";
import { ownMcpServers, type OwnMcp } from "../../src/main/own-mcp";
import type { Host } from "../../src/core/host";

// The ready-made cards on the Connections screen.
export interface McpPreset {
  preset: string;
  server: Omit<McpServer, "enabled" | "preset">;
  brand: "figma" | "atlassian";
  title: string;
  subtitle: string;
  help: string; // what to do before connecting
  tokenHelp?: string; // the API-token alternative, if there is one
  docs: string;
  examples: string[]; // things to ask once it's connected
}

export const PRESETS: McpPreset[] = [
  {
    preset: "figma-desktop",
    brand: "figma",
    title: "Figma",
    subtitle: "Desktop app · no sign-in",
    server: {
      id: "figma",
      name: "Figma",
      type: "http",
      url: "http://127.0.0.1:3845/mcp",
      auth: "none",
      ask: "writes",
    },
    help: "Open the Figma desktop app and turn on its desktop MCP server (in Dev Mode's inspect panel, or Figma menu → Preferences). Then select a frame and ask the tutor about it.",
    docs: "https://help.figma.com/hc/en-us/articles/35281186390679",
    examples: [
      "Build the selected Figma frame in SwiftUI",
      "What colours and spacing does this Figma design use?",
    ],
  },
  {
    preset: "figma-cloud",
    brand: "figma",
    title: "Figma",
    subtitle: "Cloud · sign in with Figma",
    server: {
      id: "figma-cloud",
      name: "Figma (cloud)",
      type: "http",
      url: "https://mcp.figma.com/mcp",
      auth: "oauth",
      ask: "writes",
    },
    help: "Sign in with your Figma account, then paste a Figma link into the chat. Figma only admits apps it has approved: if it refuses, use the desktop app card instead.",
    docs: "https://developers.figma.com/docs/figma-mcp-server/",
    examples: ["Turn this Figma link into a SwiftUI view: "],
  },
  {
    preset: "atlassian",
    brand: "atlassian",
    title: "Jira & Confluence",
    subtitle: "Atlassian · sign in or API token",
    server: {
      id: "atlassian",
      name: "Jira & Confluence",
      type: "http",
      url: "https://mcp.atlassian.com/v1/mcp",
      auth: "oauth",
      ask: "writes",
    },
    help: "Sign in with your Atlassian account. The tutor can then read issues and pages, and asks before it creates or changes anything.",
    tokenHelp:
      "Or use a personal API token (id.atlassian.com → Security → API tokens). Your organisation's admin has to allow API-token access.",
    docs: "https://support.atlassian.com/atlassian-rovo-mcp-server/",
    examples: [
      "Summarise my open Jira issues",
      "Make a plan for the Jira ticket ",
    ],
  },
];

const SETTING = "mcp.servers";

export function savedServers(): McpServer[] {
  return (
    vscode.workspace
      .getConfiguration("agentide")
      .get<McpServer[]>(SETTING, []) ?? []
  ).filter((s) => s && s.id && s.type);
}

export async function saveServers(list: McpServer[]): Promise<void> {
  await vscode.workspace
    .getConfiguration("agentide")
    .update(SETTING, list, vscode.ConfigurationTarget.Global);
}

// MCP servers set up for Claude Code, Codex or opencode on this Mac that aren't added here yet.
export function foundServers(): { name: string; server: OwnMcp }[] {
  const mine = savedServers();
  const same = (s: OwnMcp) =>
    mine.some((m) =>
      s.type === "http"
        ? m.url?.replace(/\/$/, "") === s.url.replace(/\/$/, "")
        : m.command === s.command &&
          (m.args ?? []).join(" ") === s.args.join(" "),
    );
  return Object.entries(ownMcpServers())
    .filter(([, s]) => !same(s))
    .map(([name, server]) => ({ name, server }));
}

// A server id: letters, digits and dashes, unique in the list.
export function freshId(base: string, taken: string[]): string {
  const clean =
    base
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 20) || "server";
  let id = clean;
  for (let n = 2; taken.includes(id); n++) id = `${clean}-${n}`;
  return id;
}

export class McpManager implements vscode.Disposable {
  readonly hub: McpHub;
  readonly onDidChange = new vscode.EventEmitter<void>();
  private disposables: vscode.Disposable[] = [];

  constructor(private ctx: vscode.ExtensionContext) {
    this.hub = new McpHub({
      secrets: ctx.secrets,
      openBrowser: (url) => void vscode.env.openExternal(vscode.Uri.parse(url)),
      version: String(ctx.extension.packageJSON.version ?? "0"),
    });
    this.hub.onChange = () => this.onDidChange.fire();
    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration(
        (e) =>
          e.affectsConfiguration(`agentide.${SETTING}`) &&
          this.hub.setServers(savedServers()),
      ),
    );
    this.hub.setServers(savedServers());
  }

  dispose(): void {
    this.hub.dispose();
    this.onDidChange.dispose();
    this.disposables.forEach((d) => d.dispose());
  }

  // --- what the Connections screen does

  // Each change saves the setting, then applies it straight away (not waiting for the settings event),
  // so a sign-in that follows finds the connection.
  async add(server: McpServer): Promise<void> {
    const list = savedServers().filter((s) => s.id !== server.id);
    await saveServers([...list, server]);
    this.hub.setServers(savedServers());
  }

  async update(id: string, patch: Partial<McpServer>): Promise<void> {
    await saveServers(
      savedServers().map((s) => (s.id === id ? { ...s, ...patch, id } : s)),
    );
    this.hub.setServers(savedServers());
  }

  async remove(id: string): Promise<void> {
    await this.hub.signOut(id);
    await saveServers(savedServers().filter((s) => s.id !== id));
    this.hub.setServers(savedServers());
  }

  // Ask for an API token (Atlassian wants "email:token" as Basic auth) and store the header.
  async askForToken(id: string): Promise<boolean> {
    const s = savedServers().find((x) => x.id === id);
    if (!s) return false;
    const atlassian = /atlassian\.com/.test(s.url ?? "");
    let value: string | undefined;
    if (atlassian) {
      const email = await vscode.window.showInputBox({
        title: `${s.name}: your Atlassian email`,
        prompt: "The email address you sign in to Atlassian with.",
        ignoreFocusOut: true,
      });
      if (!email) return false;
      const token = await vscode.window.showInputBox({
        title: `${s.name}: API token`,
        prompt:
          "A personal API token from id.atlassian.com → Security → API tokens. Stored in VS Code's secret storage.",
        password: true,
        ignoreFocusOut: true,
      });
      if (!token) return false;
      value = `Basic ${Buffer.from(`${email.trim()}:${token.trim()}`).toString("base64")}`;
      await this.update(id, { auth: "basic" });
    } else {
      const token = await vscode.window.showInputBox({
        title: `${s.name}: token`,
        prompt:
          "Sent as “Authorization: Bearer <token>”. Stored in VS Code's secret storage.",
        password: true,
        ignoreFocusOut: true,
      });
      if (!token) return false;
      value = `Bearer ${token.trim()}`;
      await this.update(id, { auth: "bearer" });
    }
    await this.ctx.secrets.store(authHeaderKey(id), value);
    await this.hub.reconnect(id);
    return true;
  }

  // --- for the tutor (Host.mcp)

  asHostTools(): NonNullable<Host["mcp"]> {
    const hub = this.hub;
    return {
      defs: () => hub.toolDefs(),
      owns: (tool) => hub.owns(tool),
      needsOk: (tool) => hub.needsOk(tool),
      describe: (tool) => {
        const t = hub.info(tool);
        return t
          ? {
              server: hub.config(t.server)?.name ?? t.server,
              title: t.title,
              description: t.description,
            }
          : undefined;
      },
      call: (tool, raw) => hub.call(tool, raw),
      summary: () =>
        savedServers()
          .filter((s) => hub.status(s.id).state === "connected")
          .map((s) => {
            const tools = hub.status(s.id).tools;
            return `- ${s.name}: ${tools.length} tools (${tools
              .slice(0, 12)
              .map((t) => t.tool)
              .join(", ")}${tools.length > 12 ? ", …" : ""})`;
          }),
    };
  }
}
