// The welcome screen: empty state, quick prompts, suggestions, the theme button and the empty-state artwork.
import { test, expect } from "@playwright/test";
import { checkPageErrors, load, messages, post } from "./webview-fixture";

checkPageErrors();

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
