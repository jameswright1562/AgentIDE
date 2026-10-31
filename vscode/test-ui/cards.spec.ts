// Question and approval cards: ask_user answers, exact actions for OK cards, and the Compare button on edits.
import { test, expect } from "@playwright/test";
import type { ChatEntry } from "../../src/core/types";
import {
  baseState,
  checkPageErrors,
  load,
  messages,
  post,
} from "./webview-fixture";

checkPageErrors();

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
