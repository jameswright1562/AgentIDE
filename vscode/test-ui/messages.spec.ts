// Rendered replies: Markdown and copy/insert, escaping, find in chat, file references, links and scrolling.
import { test, expect } from "@playwright/test";
import type { ChatEntry } from "../../src/core/types";
import type { FromWebview } from "../src/protocol";
import {
  baseState,
  checkPageErrors,
  entries,
  load,
  messages,
  post,
} from "./webview-fixture";

checkPageErrors();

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
