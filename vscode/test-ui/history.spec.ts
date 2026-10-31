// Past chats menu: filtering, keyboard selection, two-click delete, and what a busy tutor blocks.
import { test, expect } from "@playwright/test";
import {
  baseState,
  checkPageErrors,
  entries,
  load,
  messages,
  post,
} from "./webview-fixture";

checkPageErrors();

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
