// Status feedback: the activity indicator, the working row, auto-approve notice, usage tooltip and Connections badge.
import { test, expect } from "@playwright/test";
import {
  baseState,
  checkPageErrors,
  load,
  messages,
  post,
} from "./webview-fixture";

checkPageErrors();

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

test("says when every action is auto-approved", async ({ page }, info) => {
  await load(page, info.project.name, baseState({ allowAll: true }));
  await expect(page.locator(".composer-status")).toContainText(
    "Auto-approving all actions",
  );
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
