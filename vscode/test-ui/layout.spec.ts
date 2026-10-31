// Layout in narrow and wide panels, plus screenshots of the welcome screen and a chat for visual review.
import { test, expect } from "@playwright/test";
import { baseState, checkPageErrors, entries, load } from "./webview-fixture";

checkPageErrors();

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
