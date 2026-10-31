// Signing in to a subscription: the command that opens the browser, and whether you are signed in.
import { execFile } from "child_process";
import type { SubStatus } from "../../shared/types";
import { shellQuote } from "../runner";
import { bin } from "./binaries";
import type { SubKind } from "./types";

// Shell command for signing in (run in the Run panel, it opens the browser).
export const loginCommand = (kind: SubKind): string =>
  kind === "claude-subscription"
    ? `${shellQuote(bin(kind))} auth login --claudeai`
    : `${shellQuote(bin(kind))} login`;

function run(
  cmd: string,
  args: string[],
): Promise<{ code: number; out: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { timeout: 15000, encoding: "utf8" },
      (err, stdout, stderr) => {
        if (err && (err as NodeJS.ErrnoException).code === "ENOENT")
          return reject(err);
        resolve({
          code: err ? Number((err as any).code) || 1 : 0,
          out: (stdout || "") + (stderr || ""),
        });
      },
    );
  });
}

export async function subStatus(kind: SubKind): Promise<SubStatus> {
  try {
    if (kind === "claude-subscription") {
      const { out } = await run(bin(kind), ["auth", "status"]);
      const j = JSON.parse(out.slice(out.indexOf("{")));
      if (!j.loggedIn) return { loggedIn: false, detail: "Not signed in." };
      const plan = j.subscriptionType ? ` (${j.subscriptionType} plan)` : "";
      const how =
        j.authMethod === "claude.ai"
          ? `Claude account ${j.email || ""}${plan}`
          : `${j.authMethod}: this uses API credits, not your subscription`;
      return { loggedIn: true, detail: `Signed in with ${how.trim()}` };
    }
    const { code, out } = await run(bin(kind), ["login", "status"]);
    const line = out.trim().split("\n").pop() || "";
    const loggedIn =
      code === 0 && /logged in/i.test(line) && !/not logged in/i.test(line);
    return {
      loggedIn,
      detail: loggedIn
        ? line.replace(/^Logged in using/i, "Signed in with")
        : "Not signed in.",
    };
  } catch (e) {
    return { loggedIn: false, detail: (e as Error).message.slice(0, 200) };
  }
}
