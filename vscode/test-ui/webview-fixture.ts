// Shared setup for the webview specs: the bundled chat webview in Chromium, with only the VS Code message bridge mocked.
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "fs";
import { resolve } from "path";
import type { ChatEntry } from "../../src/core/types";
import type { FromWebview, ToWebview, ViewState } from "../src/protocol";

declare global {
  interface Window {
    messages: FromWebview[];
    saved: { drafts: Record<string, string> };
    acquireVsCodeApi(): unknown;
  }
}

export const baseState = (extra: Partial<ViewState> = {}): ViewState => ({
  entries: [],
  busy: false,
  model: "Local provider · test-model",
  learning: { enabled: true, language: "Swift" },
  sessions: [],
  chatId: "first",
  context: "Sources/main.swift · line 3",
  needsKey: false,
  queued: [],
  allowAll: false,
  reasoning: "default",
  ...extra,
});
export const entries: ChatEntry[] = [
  { id: "user", role: "user", content: "Please explain the calculator" },
  {
    id: "assistant",
    role: "assistant",
    content:
      "The **calculator** uses `Sources/main.swift:3`.\n\n```swift\nlet x = 1 < 2\n```\n\n[Docs](https://example.com/help)",
  },
];
const midnight = JSON.parse(
  readFileSync(resolve("themes/agentide-midnight-color-theme.json"), "utf8"),
) as { colors: Record<string, string> };

const pageErrors = new WeakMap<Page, string[]>();
// Call once at the top of a spec file: each test in it then fails if the page threw an error.
export function checkPageErrors(): void {
  test.beforeEach(({ page }) => {
    const errors: string[] = [];
    pageErrors.set(page, errors);
    page.on("pageerror", (error) => errors.push(error.message));
  });
  test.afterEach(({ page }) => {
    expect(pageErrors.get(page)).toEqual([]);
  });
}

export async function post(page: Page, message: ToWebview): Promise<void> {
  await page.evaluate(
    (data) => window.dispatchEvent(new MessageEvent("message", { data })),
    message,
  );
}

export async function messages(page: Page, type: FromWebview["type"]) {
  return page.evaluate(
    (type) => window.messages.filter((m) => m.type === type),
    type,
  );
}

export async function load(
  page: Page,
  theme: string,
  state = baseState(),
  drafts: Record<string, string> = {},
) {
  const light = theme === "light" || theme === "high-contrast-light";
  const background = light
    ? "#f3f3f3"
    : theme === "high-contrast"
      ? "#000000"
      : "#252526";
  const foreground = light ? "#242424" : "#eeeeee";
  const css = `:root { --vscode-font-family: Arial, sans-serif; --vscode-font-size: 13px; --vscode-foreground: ${foreground}; --vscode-sideBar-background: ${background}; --vscode-input-background: ${light ? "#ffffff" : "#313131"}; --vscode-input-foreground: ${foreground}; --vscode-descriptionForeground: ${light ? "#555555" : "#bbbbbb"}; --vscode-button-background: #0078d4; --vscode-button-foreground: #ffffff; --vscode-button-secondaryBackground: ${light ? "#dddddd" : "#444444"}; --vscode-button-secondaryForeground: ${foreground}; --vscode-focusBorder: ${theme === "high-contrast" ? "#ffff00" : "#0078d4"}; --vscode-panel-border: ${light ? "#cccccc" : "#666666"}; --vscode-widget-border: var(--vscode-panel-border); --vscode-menu-background: ${background}; --vscode-editor-font-family: monospace; --vscode-editor-font-size: 12px; --vscode-textLink-foreground: ${light ? "#005a9e" : "#75beff"}; --vscode-badge-background: ${light ? "#dddddd" : "#444444"}; --vscode-badge-foreground: ${foreground}; --vscode-editor-findMatchHighlightBackground: ${light ? "#ffedb2" : "#4b4200"}; }`;
  const themeCss =
    theme === "agentide"
      ? `:root { ${Object.entries(midnight.colors)
          .map(
            ([key, color]) => `--vscode-${key.replace(/\./g, "-")}: ${color};`,
          )
          .join(" ")} }`
      : "";
  const themeClass =
    theme === "agentide" || theme === "dark"
      ? "vscode-dark"
      : theme === "light"
        ? "vscode-light"
        : `vscode-${theme}`;
  await page.route("http://agentide.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/")
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><head><style>${css}${themeCss}</style><link rel="stylesheet" href="/webview.css"><link rel="stylesheet" href="/codicon.css"></head><body class="${themeClass}"><div id="app"></div><script src="/webview.js"></script></body></html>`,
      });
    const file = resolve("dist", path.slice(1));
    await route.fulfill({
      body: readFileSync(file),
      contentType: path.endsWith(".js")
        ? "text/javascript"
        : path.endsWith(".css")
          ? "text/css"
          : "font/ttf",
    });
  });
  await page.addInitScript((drafts) => {
    window.messages = [];
    window.saved = { drafts };
    window.acquireVsCodeApi = () => ({
      postMessage: (message: FromWebview) => window.messages.push(message),
      getState: () => window.saved,
      setState: (saved: typeof window.saved) => {
        window.saved = structuredClone(saved);
      },
    });
  }, drafts);
  await page.goto("http://agentide.test/");
  await expect.poll(async () => (await messages(page, "ready")).length).toBe(1);
  await post(page, { type: "state", state });
}
