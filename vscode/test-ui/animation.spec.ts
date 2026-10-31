// Motion: entrance animations, hover lift, streamed words fading in, and reduced-motion settings.
import { test, expect } from "@playwright/test";
import type { ChatEntry } from "../../src/core/types";
import {
  baseState,
  checkPageErrors,
  entries,
  load,
  post,
} from "./webview-fixture";

checkPageErrors();

test("suggestion hover still lifts after the entrance animation", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await load(page, info.project.name);
  const card = page.locator(".suggestions button").first();
  await card.hover();
  await expect(card).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, -2)");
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
