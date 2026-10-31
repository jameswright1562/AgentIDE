// The Connections screen (MCP servers) in Chromium. Only the VS Code message bridge is mocked.
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "fs";
import { resolve } from "path";
import type { ConnectionsState, FromConnections } from "../src/protocol";

declare global {
  interface Window {
    sent: FromConnections[];
  }
}

const state: ConnectionsState = {
  servers: [
    {
      id: "figma",
      name: "Figma",
      preset: "figma-desktop",
      type: "http",
      where: "http://127.0.0.1:3845/mcp",
      auth: "none",
      ask: "writes",
      enabled: true,
      state: "connected",
      tools: [
        { name: "get_design_context", title: "Get design context", description: "Code for a node", readOnly: true },
        { name: "create_rules", title: "Create rules", description: "Writes rules", readOnly: false },
      ],
    },
    { id: "atlassian", name: "Jira & Confluence", preset: "atlassian", type: "http", where: "https://mcp.atlassian.com/v1/mcp", auth: "oauth", ask: "writes", enabled: true, state: "signin", tools: [] },
  ],
  presets: [
    { preset: "figma-desktop", brand: "figma", title: "Figma", subtitle: "Desktop app · no sign-in", help: "Turn on the server.", docs: "https://help.figma.com", examples: ["Build the selected Figma frame in SwiftUI"], id: "figma", added: true },
    { preset: "figma-cloud", brand: "figma", title: "Figma", subtitle: "Cloud · sign in with Figma", help: "Sign in.", docs: "https://figma.com", examples: [], id: "figma-cloud", added: false },
    { preset: "atlassian", brand: "atlassian", title: "Jira & Confluence", subtitle: "Atlassian · sign in or API token", help: "Sign in.", tokenHelp: "Or a token.", docs: "https://atlassian.com", examples: [], id: "atlassian", added: true },
  ],
  found: [{ name: "webstorm", type: "http", where: "http://127.0.0.1:64542/stream" }],
};

async function load(page: Page): Promise<void> {
  await page.route("http://agentide.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/")
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><head><style>:root{--vscode-foreground:#eee;--vscode-editor-background:#1e1e1e;--vscode-button-background:#0078d4;--vscode-button-foreground:#fff}</style><link rel="stylesheet" href="/connections.css"><link rel="stylesheet" href="/codicon.css"></head><body class="vscode-dark"><div id="app"></div><script src="/connections.js"></script></body></html>`,
      });
    await route.fulfill({
      body: readFileSync(resolve("dist", path.slice(1))),
      contentType: path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css" : "font/ttf",
    });
  });
  await page.addInitScript(() => {
    window.sent = [];
    (window as any).acquireVsCodeApi = () => ({ postMessage: (m: FromConnections) => window.sent.push(m) });
  });
  await page.goto("http://agentide.test/");
  await expect.poll(() => page.evaluate(() => window.sent.filter((m) => m.type === "ready").length)).toBe(1);
  await page.evaluate((s) => window.dispatchEvent(new MessageEvent("message", { data: { type: "state", state: s } })), state);
}
const sent = (page: Page) => page.evaluate(() => window.sent.filter((m) => m.type !== "ready"));

test("shows a card per server with its status, and connecting posts the preset", async ({ page }) => {
  await load(page);
  await expect(page.getByRole("heading", { name: "Connections" })).toBeVisible();
  await expect(page.locator(".hero-stat")).toHaveText("1 connected · 2 tools");
  await expect(page.locator(".card.state-connected .pill")).toHaveText("Connected · 2 tools");
  await expect(page.locator(".card.state-signin .pill")).toHaveText("Sign-in needed");
  await page.locator(".card.new").getByRole("button", { name: "Connect" }).click();
  expect(await sent(page)).toEqual([{ type: "addPreset", preset: "figma-cloud" }]);
});

test("connected cards list tools, set when to ask, and try example prompts", async ({ page }) => {
  await load(page);
  const card = page.locator(".card.state-connected");
  await card.getByRole("button", { name: "2 tools" }).click();
  await expect(card.locator(".tools li")).toHaveCount(2);
  await expect(card.locator(".tag.read")).toHaveText("reads");
  await expect(card.locator(".tag.write")).toHaveText("may change");
  await card.getByRole("radio", { name: "Every call" }).click();
  await card.getByRole("button", { name: /Build the selected Figma frame/ }).click();
  await card.getByRole("switch", { name: "Turn off Figma" }).click();
  expect(await sent(page)).toEqual([
    { type: "setAsk", id: "figma", ask: "always" },
    { type: "ask", text: "Build the selected Figma frame in SwiftUI" },
    { type: "toggle", id: "figma", enabled: false },
  ]);
});

test("sign-in, tokens, found servers and your own server", async ({ page }) => {
  await load(page);
  const jira = page.locator(".card.state-signin");
  await jira.getByRole("button", { name: "Sign in" }).click();
  await jira.getByRole("button", { name: "Use a token" }).click();
  await page.getByRole("button", { name: "Add" }).first().click();
  await page.getByLabel("Name").fill("Linear");
  await page.getByLabel(/Server URL/).fill("https://mcp.linear.app/mcp");
  await page.getByRole("button", { name: "Add server" }).click();
  expect(await sent(page)).toEqual([
    { type: "signIn", id: "atlassian" },
    { type: "token", id: "atlassian" },
    { type: "addFound", name: "webstorm" },
    { type: "addCustom", name: "Linear", target: "https://mcp.linear.app/mcp" },
  ]);
});
