// Exercise the actual bundled webview in Chromium. Only the VS Code message bridge is mocked.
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

const baseState = (extra: Partial<ViewState> = {}): ViewState => ({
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
const entries: ChatEntry[] = [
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
test.beforeEach(({ page }) => {
  const errors: string[] = [];
  pageErrors.set(page, errors);
  page.on("pageerror", (error) => errors.push(error.message));
});
test.afterEach(({ page }) => {
  expect(pageErrors.get(page)).toEqual([]);
});

async function post(page: Page, message: ToWebview): Promise<void> {
  await page.evaluate(
    (data) => window.dispatchEvent(new MessageEvent("message", { data })),
    message,
  );
}

async function messages(page: Page, type: FromWebview["type"]) {
  return page.evaluate(
    (type) => window.messages.filter((m) => m.type === type),
    type,
  );
}

async function load(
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

test("empty state, quick prompts and send-button state", async ({
  page,
}, info) => {
  await load(page, info.project.name);
  await expect(
    page.getByRole("heading", { name: "Your Swift tutor" }),
  ).toBeVisible();
  await expect(page.locator(".logo")).toBeInViewport({ ratio: 1 });
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Export chat as Markdown" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Make a plan", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Ask the tutor" }),
  ).toHaveValue("Make a step-by-step plan for: ");
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeEnabled();
  expect(await messages(page, "ask")).toHaveLength(0);
});

test("welcome suggestions preserve prompts and theme selection is explicit", async ({
  page,
}, info) => {
  await load(page, info.project.name);
  expect(await messages(page, "applyTheme")).toHaveLength(0);
  await page
    .getByRole("button", { name: /Try the AgentIDE Midnight theme/ })
    .click();
  expect(await messages(page, "applyTheme")).toEqual([{ type: "applyTheme" }]);
  await page.getByRole("button", { name: /Understand a concept/ }).click();
  expect(await messages(page, "ask")).toEqual([
    {
      type: "ask",
      text: "What's the difference between let and var in Swift?",
    },
  ]);
});

test("suggestion hover still lifts after the entrance animation", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await load(page, info.project.name);
  const card = page.locator(".suggestions button").first();
  await card.hover();
  await expect(card).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, -2)");
});

test("activity distinguishes replying, approval and ready", async ({
  page,
}, info) => {
  await load(page, info.project.name);
  await expect(page.locator(".activity")).toHaveAttribute(
    "data-state",
    "ready",
  );
  await post(page, {
    type: "entries",
    chatId: "first",
    busy: true,
    sessions: [],
    entries: [
      { id: "stream", role: "assistant", content: "", streaming: true },
    ],
  });
  await expect(page.locator(".activity-label")).toHaveText("Thinking");
  await expect(page.locator(".chat")).toHaveClass(/is-busy/);
  await post(page, {
    type: "entries",
    chatId: "first",
    busy: true,
    sessions: [],
    entries: [
      {
        id: "confirm",
        role: "confirm",
        tool: "run_command",
        title: "Run tests?",
        command: "npm test",
        status: "pending",
      },
    ],
  });
  await expect(page.locator(".activity")).toHaveAttribute(
    "data-state",
    "approval",
  );
  await expect(page.locator(".activity-label")).toHaveText("Your approval");
  await post(page, {
    type: "entries",
    chatId: "first",
    busy: false,
    sessions: [],
    entries: [],
  });
  await expect(page.locator(".activity-label")).toHaveText("Ready");
  await expect(page.locator(".chat")).not.toHaveClass(/is-busy/);
});

test("stream updates do not replay message entrance animations", async ({
  page,
}, info) => {
  await load(page, info.project.name);
  const stream: ChatEntry = {
    id: "stream",
    role: "assistant",
    content: "First words",
    streaming: true,
  };
  await post(page, {
    type: "entries",
    chatId: "first",
    busy: true,
    sessions: [],
    entries: [stream],
  });
  await expect(page.locator(".msg")).toHaveClass(/arriving/);
  await post(page, {
    type: "entries",
    chatId: "first",
    busy: true,
    sessions: [],
    entries: [{ ...stream, content: "First words and more" }],
  });
  await expect(page.locator(".msg")).not.toHaveClass(/arriving/);
  await expect(page.locator(".msg")).toHaveCSS("animation-name", "none");
});

test("empty-state artwork survives busy refreshes", async ({ page }, info) => {
  await load(page, info.project.name);
  await page
    .locator(".empty")
    .evaluate((el) => el.setAttribute("data-preserved", "yes"));
  await post(page, {
    type: "entries",
    chatId: "first",
    busy: true,
    sessions: [],
    entries: [],
  });
  await expect(page.locator(".empty")).toHaveAttribute("data-preserved", "yes");
});

test("reduced motion disables decorative and streaming animations", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await load(page, info.project.name);
  await expect(page.locator(".logo")).toHaveCSS("animation-name", "none");
  await expect(page.locator(".suggestions button").first()).toHaveCSS(
    "animation-name",
    "none",
  );
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toHaveCSS("transition-duration", "0s");
  await post(page, {
    type: "entries",
    chatId: "first",
    busy: true,
    sessions: [],
    entries: [
      { id: "stream", role: "assistant", content: "", streaming: true },
    ],
  });
  await expect(page.locator(".typing i").first()).toHaveCSS(
    "animation-name",
    "none",
  );
  await expect(page.locator(".activity-dot")).toHaveCSS(
    "animation-name",
    "none",
  );
  expect(
    await page
      .locator(".input")
      .evaluate((el) => getComputedStyle(el, "::before").animationName),
  ).toBe("none");
});

test("drafts survive chat switches and same-chat state refreshes", async ({
  page,
}, info) => {
  await load(page, info.project.name);
  const input = page.getByRole("textbox", { name: "Ask the tutor" });
  await input.fill("unfinished first question");
  expect(await page.evaluate(() => window.saved.drafts.first)).toBe(
    "unfinished first question",
  );
  await post(page, {
    type: "state",
    state: baseState({
      chatId: "second",
      sessions: [{ id: "first", title: "First", updatedAt: Date.now() }],
    }),
  });
  await expect(input).toHaveValue("");
  await input.fill("second draft");
  await post(page, {
    type: "state",
    state: baseState({ chatId: "second", model: "Changed model" }),
  });
  await expect(input).toHaveValue("second draft");
  await post(page, { type: "state", state: baseState() });
  await expect(input).toHaveValue("unfinished first question");
});

test("restores saved drafts after webview recreation", async ({
  page,
}, info) => {
  await load(page, info.project.name, baseState(), {
    first: "saved before reload",
  });
  await expect(
    page.getByRole("textbox", { name: "Ask the tutor" }),
  ).toHaveValue("saved before reload");
});

test("submits once, clears saved draft and queues messages typed while busy", async ({
  page,
}, info) => {
  await load(page, info.project.name);
  const input = page.getByRole("textbox", { name: "Ask the tutor" });
  await input.fill("  a question  ");
  await input.press("Enter");
  await input.fill("next question");
  await input.press("Enter");
  // the second Enter happens while the tutor is busy: it is sent as an ask and the extension queues it
  expect(await messages(page, "ask")).toEqual([
    { type: "ask", text: "a question" },
    { type: "ask", text: "next question" },
  ]);
  await expect(input).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "Stop", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  expect(await messages(page, "stop")).toHaveLength(1);
});

test("shows queued messages, lets you remove one, and steers with Ctrl+Enter", async ({
  page,
}, info) => {
  await load(
    page,
    info.project.name,
    baseState({ busy: true, queued: ["first queued", "second queued"] }),
  );
  await expect(page.locator(".queued")).toHaveCount(2);
  await page
    .getByRole("button", { name: "Remove queued message: second queued" })
    .click();
  expect(await messages(page, "unqueue")).toEqual([
    { type: "unqueue", index: 1 },
  ]);
  const input = page.getByRole("textbox", { name: "Ask the tutor" });
  await input.fill("change of plan");
  await input.press("Control+Enter");
  expect(await messages(page, "steer")).toEqual([
    { type: "steer", text: "change of plan" },
  ]);
  await input.fill("or use the button");
  await page.getByRole("button", { name: "Send now" }).click();
  expect(await messages(page, "steer")).toHaveLength(2);
});

test("says when every action is auto-approved", async ({ page }, info) => {
  await load(page, info.project.name, baseState({ allowAll: true }));
  await expect(page.locator(".composer-status")).toContainText(
    "Auto-approving all actions",
  );
});

test("ask_user question cards post the chosen option or the typed answer", async ({
  page,
}, info) => {
  const pending: ChatEntry = {
    id: "q",
    role: "question",
    question: "Which style?",
    options: ["Short", "Long"],
    status: "pending",
  };
  await load(
    page,
    info.project.name,
    baseState({ busy: true, entries: [pending] }),
  );
  await expect(page.locator(".composer-status")).toHaveText(
    "Waiting for your answer",
  );
  await expect(page.locator(".activity-label")).toHaveText("Your answer");
  await page.getByRole("button", { name: "Short", exact: true }).click();
  await page.getByRole("textbox", { name: "Your answer" }).fill("Medium");
  await page.getByRole("textbox", { name: "Your answer" }).press("Enter");
  expect(await messages(page, "answerQuestion")).toEqual([
    { type: "answerQuestion", id: "q", text: "Short" },
    { type: "answerQuestion", id: "q", text: "Medium" },
  ]);
  await post(page, {
    type: "entries",
    chatId: "first",
    busy: true,
    sessions: [],
    entries: [{ ...pending, status: "answered", answer: "Short" } as ChatEntry],
  });
  await expect(page.locator(".question .status")).toHaveText(
    "You answered: Short",
  );
  await expect(
    page.getByRole("button", { name: "Short", exact: true }),
  ).toHaveCount(0);
});

test("the reasoning dropdown shows the setting and posts changes", async ({
  page,
}, info) => {
  await load(page, info.project.name, baseState({ reasoning: "medium" }));
  const select = page.getByRole("combobox", { name: "Reasoning effort" });
  await expect(select).toHaveValue("medium");
  await select.selectOption("high");
  expect(await messages(page, "setReasoning")).toEqual([
    { type: "setReasoning", level: "high" },
  ]);
});
test("Shift+Enter adds a newline and composition Enter does not submit", async ({
  page,
}, info) => {
  await load(page, info.project.name);
  const input = page.getByRole("textbox", { name: "Ask the tutor" });
  await input.fill("line one");
  await input.press("End");
  await input.press("Shift+Enter");
  await input.press("a");
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  expect(await messages(page, "ask")).toHaveLength(0);
  await expect(input).toHaveValue("line one\na");
});

test("renders Markdown safely and copies exact code through the host", async ({
  page,
}, info) => {
  await load(page, info.project.name, baseState({ entries }));
  await expect(page.locator(".md strong")).toHaveText("calculator");
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  const [copy] = (await messages(page, "copy")) as Extract<
    FromWebview,
    { type: "copy" }
  >[];
  expect(copy.text).toBe("let x = 1 < 2");
  await post(page, { type: "copied", id: copy.id });
  await expect(
    page.getByRole("button", { name: "Copied", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  expect(await messages(page, "insert")).toEqual([
    { type: "insert", code: "let x = 1 < 2" },
  ]);
});

test("copies entire replies as original Markdown and exports chat", async ({
  page,
}, info) => {
  await load(page, info.project.name, baseState({ entries }));
  await page.getByRole("button", { name: "Copy reply" }).click();
  expect((await messages(page, "copy"))[0]).toMatchObject({
    text: entries[1].role === "assistant" ? entries[1].content : "",
  });
  await page.getByRole("button", { name: "Export chat as Markdown" }).click();
  expect(await messages(page, "exportChat")).toHaveLength(1);
});

test("escapes user content and raw HTML in replies", async ({ page }, info) => {
  await load(
    page,
    info.project.name,
    baseState({
      entries: [
        { id: "u", role: "user", content: '<img src=x onerror="alert(1)">' },
        { id: "a", role: "assistant", content: "<script>alert(1)</script>" },
      ],
    }),
  );
  await expect(page.locator(".list img, .list script")).toHaveCount(0);
  await expect(page.locator(".bubble")).toContainText("<img src=x");
  await expect(page.locator(".assistant")).toContainText(
    "<script>alert(1)</script>",
  );
});

test("find navigates matches, wraps and closes with Escape", async ({
  page,
}, info) => {
  await load(page, info.project.name, baseState({ entries }));
  await page.getByRole("textbox", { name: "Ask the tutor" }).press("Control+f");
  await page.locator(".find-query").fill("calculator");
  await expect(page.locator(".find-count")).toHaveText("1 of 2");
  await expect(page.locator(".search-current")).toHaveClass(/user/);
  await page.getByRole("button", { name: "Next match" }).click();
  await expect(page.locator(".find-count")).toHaveText("2 of 2");
  await page.getByRole("button", { name: "Next match" }).click();
  await expect(page.locator(".find-count")).toHaveText("1 of 2");
  await page.locator(".find-query").fill("does not exist");
  await expect(page.locator(".find-count")).toHaveText("No matches");
  await expect(page.getByRole("button", { name: "Next match" })).toBeDisabled();
  await page.locator(".find-query").press("Escape");
  await expect(page.locator(".find-bar")).toBeHidden();
  await expect(
    page.getByRole("textbox", { name: "Ask the tutor" }),
  ).toBeFocused();
  await expect(page.locator(".search-hit")).toHaveCount(0);
});

test("history filters and supports keyboard selection", async ({
  page,
}, info) => {
  await load(
    page,
    info.project.name,
    baseState({
      sessions: [
        { id: "first", title: "Calculator", updatedAt: Date.now() },
        { id: "second", title: "Swift optionals", updatedAt: Date.now() },
      ],
    }),
  );
  await page.getByRole("button", { name: "Past chats" }).click();
  await expect(
    page.getByRole("searchbox", { name: "Filter past chats" }),
  ).toBeFocused();
  await page
    .getByRole("searchbox", { name: "Filter past chats" })
    .fill("optional");
  await expect(page.locator("[data-chat]")).toHaveCount(1);
  await page.locator('[data-chat="second"]').focus();
  await page.keyboard.press("Enter");
  expect(await messages(page, "switchChat")).toEqual([
    { type: "switchChat", id: "second" },
  ]);
  await expect(page.locator(".menu")).toBeHidden();
});

test("history deletion requires two clicks without switching chats", async ({
  page,
}, info) => {
  await load(
    page,
    info.project.name,
    baseState({
      sessions: [{ id: "first", title: "Calculator", updatedAt: Date.now() }],
    }),
  );
  await page.getByRole("button", { name: "Past chats" }).click();
  const button = page.getByRole("button", { name: "Delete chat: Calculator" });
  await button.click();
  expect(await messages(page, "deleteChat")).toHaveLength(0);
  await button.click();
  expect(await messages(page, "deleteChat")).toEqual([
    { type: "deleteChat", id: "first" },
  ]);
  expect(await messages(page, "switchChat")).toHaveLength(0);
});

test("deleting the active chat cannot resurrect its saved draft", async ({
  page,
}, info) => {
  await load(
    page,
    info.project.name,
    baseState({
      sessions: [{ id: "first", title: "Calculator", updatedAt: Date.now() }],
    }),
  );
  await page
    .getByRole("textbox", { name: "Ask the tutor" })
    .fill("a draft to delete");
  await page.getByRole("button", { name: "Past chats" }).click();
  const button = page.getByRole("button", { name: "Delete chat: Calculator" });
  await button.click();
  await button.click();
  await post(page, { type: "state", state: baseState({ chatId: "new" }) });
  expect(await page.evaluate(() => window.saved.drafts.first)).toBeUndefined();
});

test("file references with spaces remain keyboard-accessible", async ({
  page,
}, info) => {
  await load(
    page,
    info.project.name,
    baseState({
      entries: [
        {
          id: "a",
          role: "assistant",
          content: "See `Sources/My File.swift:12`.",
        },
      ],
    }),
  );
  const ref = page.getByRole("link", { name: "Sources/My File.swift:12" });
  await ref.focus();
  await ref.press("Enter");
  expect(await messages(page, "openRef")).toEqual([
    { type: "openRef", ref: "Sources/My File.swift:12" },
  ]);
});

test("busy history cannot switch or delete and stale stream updates are ignored", async ({
  page,
}, info) => {
  await load(
    page,
    info.project.name,
    baseState({
      busy: true,
      entries,
      sessions: [{ id: "second", title: "Other chat", updatedAt: Date.now() }],
    }),
  );
  await page.getByRole("button", { name: "Past chats" }).click();
  await expect(page.locator("[data-chat]")).toBeDisabled();
  await expect(page.locator("[data-delete]")).toBeDisabled();
  await post(page, {
    type: "entries",
    chatId: "old-chat",
    busy: false,
    entries: [],
    sessions: [],
  });
  await expect(page.locator(".msg")).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "Stop", exact: true }),
  ).toBeVisible();
});

test("approval cards show exact actions and waiting status", async ({
  page,
}, info) => {
  await load(
    page,
    info.project.name,
    baseState({
      busy: true,
      entries: [
        {
          id: "confirm",
          role: "confirm",
          tool: "run_command",
          title: "Run tests?",
          command: "npm test",
          cwd: "/project",
          reason: "Verify the fix",
          status: "pending",
        },
      ],
    }),
  );
  await expect(page.locator(".composer-status")).toHaveText(
    "Waiting for your approval",
  );
  await expect(
    page.getByRole("button", { name: "Always allow until restart" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  expect(await messages(page, "answer")).toEqual([
    { type: "answer", id: "confirm", decision: "approved" },
  ]);
});

test("file references support keyboard navigation and external links use host", async ({
  page,
}, info) => {
  await load(page, info.project.name, baseState({ entries }));
  const ref = page.getByRole("link", { name: "Sources/main.swift:3" });
  await ref.focus();
  await ref.press("Space");
  expect(await messages(page, "openRef")).toEqual([
    { type: "openRef", ref: "Sources/main.swift:3" },
  ]);
  await page.getByRole("link", { name: "Docs" }).click();
  expect(await messages(page, "openLink")).toEqual([
    { type: "openLink", href: "https://example.com/help" },
  ]);
  expect(page.url()).toBe("http://agentide.test/");
});

test("scrolling up reveals jump-to-latest and streaming preserves reading position", async ({
  page,
}, info) => {
  const long: ChatEntry[] = Array.from({ length: 30 }, (_, i) => ({
    id: String(i),
    role: "assistant",
    content: `Reply ${i}\n\n${"A long explanation. ".repeat(20)}`,
  }));
  await load(page, info.project.name, baseState({ entries: long }));
  await page.locator(".list").evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(
    page.getByRole("button", { name: "Jump to latest" }),
  ).toBeVisible();
  await post(page, {
    type: "entries",
    chatId: "first",
    busy: true,
    sessions: [],
    entries: [
      ...long,
      { id: "stream", role: "assistant", content: "new text", streaming: true },
    ],
  });
  expect(await page.locator(".list").evaluate((el) => el.scrollTop)).toBe(0);
  await page.getByRole("button", { name: "Jump to latest" }).click();
  await expect(
    page.getByRole("button", { name: "Jump to latest" }),
  ).toBeHidden();
  expect(
    await page
      .locator(".list")
      .evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight),
  ).toBeLessThan(2);
});

for (const width of [280, 360, 800]) {
  test(`fits a ${width}px panel without horizontal overflow`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 720 });
    await load(
      page,
      info.project.name,
      baseState({
        entries,
        model: "A very long provider and model name that should truncate",
      }),
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await expect(
      page.getByRole("button", { name: "Settings", exact: true }),
    ).toBeInViewport();
    await expect(
      page.getByRole("textbox", { name: "Ask the tutor" }),
    ).toBeInViewport();
    await expect(page.locator(".codeblock")).toBeVisible();
  });

  test(`welcome and history fit a ${width}px panel`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 720 });
    await load(
      page,
      info.project.name,
      baseState({
        sessions: [
          { id: "first", title: "A saved chat", updatedAt: Date.now() },
        ],
      }),
    );
    await expect(
      page.getByRole("textbox", { name: "Ask the tutor" }),
    ).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.getByRole("button", { name: "Past chats" }).click();
    const bounds = await page.locator(".menu").boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
  });
}

test("captures the welcome screen for visual review", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await load(page, info.project.name);
  await expect(
    page.getByRole("button", { name: /Try the AgentIDE Midnight theme/ }),
  ).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("welcome-review.png") });
});

test("captures the rendered chat for visual review", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 1000 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await load(
    page,
    info.project.name,
    baseState({
      entries: [
        ...entries,
        {
          id: "tool",
          role: "tool",
          name: "annotate_code",
          label: "Note on Sources/main.swift:3 — Use addition",
          path: "/project/Sources/main.swift",
          line: 3,
          ok: true,
        },
        {
          id: "confirmation",
          role: "confirm",
          tool: "edit_file",
          title: "Edit Sources/main.swift (line 3)?",
          before: "return a - b",
          after: "return a + b",
          lang: "swift",
          status: "pending",
        },
      ],
      busy: true,
    }),
  );
  await page.screenshot({ path: info.outputPath("chat-review.png") });
});

test("streamed words fade in, finished replies from history don't", async ({
  page,
}, info) => {
  await load(page, info.project.name);
  const stream: ChatEntry = {
    id: "fade",
    role: "assistant",
    content: "Words arrive",
    streaming: true,
  };
  const at = (entry: ChatEntry, busy = true) =>
    post(page, { type: "entries", chatId: "first", busy, sessions: [], entries: [entry] });
  await at(stream);
  await expect(page.locator(".msg.assistant .fresh").first()).toHaveCSS("animation-name", "word-in");
  await at({ ...stream, content: "Words arrive one by one" });
  const msg = page.locator(".msg.assistant");
  await expect(msg).toContainText("one by one");
  await expect(msg).toHaveCount(1);
  // the element is updated in place, not rebuilt
  await msg.evaluate((el) => ((el as any).marker = true));
  await at({ ...stream, content: "Words arrive one by one, smoothly" });
  expect(await msg.evaluate((el) => (el as any).marker)).toBe(true);
  // a reply loaded from history has no fade
  await post(page, { type: "state", state: baseState({ chatId: "other", entries }) });
  await expect(page.locator(".msg.assistant .fresh")).toHaveCount(0);
});

test("a shimmering status row says what the tutor is doing between replies", async ({
  page,
}, info) => {
  await load(page, info.project.name);
  await post(page, {
    type: "entries",
    chatId: "first",
    busy: true,
    sessions: [],
    activity: "Reading the code",
    entries: [{ id: "u", role: "user", content: "Why?" }],
  });
  const row = page.locator(".working");
  await expect(row).toHaveText("Reading the code…");
  await expect(row).toHaveAttribute("role", "status");
  await expect(row.locator(".shimmer")).toHaveCSS("animation-name", info.project.name.startsWith("high-contrast") ? "none" : "shimmer");
  await post(page, {
    type: "entries",
    chatId: "first",
    busy: false,
    sessions: [],
    entries: [{ id: "u", role: "user", content: "Why?" }],
  });
  await expect(row).toHaveCount(0);
});

test("@ opens a menu of things to attach; arrows and Enter pick one", async ({
  page,
}, info) => {
  await load(page, info.project.name);
  const box = page.getByRole("textbox", { name: "Ask the tutor" });
  await box.fill("Why does this fail @");
  const menu = page.getByRole("listbox", { name: "Attach to your message" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("option")).toHaveText([/@file/, /@selection/, /@errors/, /@terminal/]);
  await box.press("ArrowDown");
  await box.press("ArrowDown");
  await box.press("Enter");
  await expect(box).toHaveValue("Why does this fail @errors ");
  await expect(menu).toBeHidden();
  expect(await messages(page, "ask")).toEqual([]); // Enter picked, it didn't send
  // @file asks the extension for matching files
  await box.fill("see @file:ma");
  await expect.poll(async () => (await messages(page, "files")).at(-1)).toEqual({ type: "files", query: "ma" });
  await post(page, { type: "files", query: "ma", files: ["Sources/main.swift"] });
  await expect(menu.getByRole("option")).toHaveText([/main\.swift/]);
  await box.press("Tab");
  await expect(box).toHaveValue("see @file:Sources/main.swift ");
  // sent mentions show as chips
  await box.press("Enter");
  await post(page, {
    type: "entries",
    chatId: "first",
    busy: true,
    sessions: [],
    entries: [{ id: "u", role: "user", content: "see @file:Sources/main.swift" }],
  });
  await expect(page.locator(".bubble .mention")).toHaveText("@file:Sources/main.swift");
});

test("the usage tooltip adds up the whole chat; Connections shows its count", async ({
  page,
}, info) => {
  await load(
    page,
    info.project.name,
    baseState({
      usage: { used: 41200, input: 40000, output: 1200, cached: 30000, window: 200000, model: "m", total: { input: 182400, output: 6100, cost: 0.4213 } },
      connections: { connected: 2, total: 3 },
    }),
  );
  await expect(page.locator(".usage-total")).toHaveText(/This chat\s*182k in · 6,100 out · \$0\.42/);
  const plug = page.getByRole("button", { name: "Connections" });
  await expect(plug.locator(".badge")).toHaveText("2");
  await plug.click();
  expect((await messages(page, "openConnections")).length).toBe(1);
});

test("edit cards offer Compare", async ({ page }, info) => {
  await load(
    page,
    info.project.name,
    baseState({
      busy: true,
      entries: [
        { id: "edit", role: "confirm", tool: "edit_file", title: "Edit main.swift (lines 3–3)?", before: "a - b", after: "a + b", lang: "swift", path: "/p/main.swift", startLine: 3, endLine: 3, status: "pending" },
      ],
    }),
  );
  await page.getByRole("button", { name: "Compare" }).click();
  expect(await messages(page, "diff")).toEqual([{ type: "diff", id: "edit" }]);
  expect(await page.locator("[data-answer]").count()).toBe(3);
});
