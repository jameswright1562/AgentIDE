// The message box: drafts, sending and queueing, steering, reasoning level, Shift+Enter and the @ attach menu.
import { test, expect } from "@playwright/test";
import {
  baseState,
  checkPageErrors,
  load,
  messages,
  post,
} from "./webview-fixture";

checkPageErrors();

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
