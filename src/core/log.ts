// A tiny logger the shared code can call without knowing where the lines go. The VS Code extension
// plugs in its Output channel (vscode/src/log.ts); without a sink, nothing is printed.
export const LEVELS = ["off", "error", "warn", "info", "debug", "trace"] as const;
export type LogLevel = (typeof LEVELS)[number];

type Sink = (level: LogLevel, scope: string, message: string) => void;

let sink: Sink | undefined;
let threshold = LEVELS.indexOf("info");

export function setLogSink(fn: Sink | undefined): void {
  sink = fn;
}

export function setLogLevel(level: string): void {
  const i = LEVELS.indexOf(level as LogLevel);
  threshold = i < 0 ? LEVELS.indexOf("info") : i;
}

// true if a line at this level would be shown (use it to skip building expensive messages)
export const logEnabled = (level: LogLevel): boolean =>
  !!sink && LEVELS.indexOf(level) <= threshold && level !== "off";

function write(level: LogLevel, scope: string, message: string | (() => string)) {
  if (!logEnabled(level)) return;
  sink!(level, scope, typeof message === "function" ? message() : message);
}

// Pass a function for messages that are costly to build; it only runs when the level is on.
export const log = {
  error: (scope: string, m: string | (() => string)) => write("error", scope, m),
  warn: (scope: string, m: string | (() => string)) => write("warn", scope, m),
  info: (scope: string, m: string | (() => string)) => write("info", scope, m),
  debug: (scope: string, m: string | (() => string)) => write("debug", scope, m),
  trace: (scope: string, m: string | (() => string)) => write("trace", scope, m),
};

export const clip = (s: string, n = 300): string =>
  s.length > n ? `${s.slice(0, n)}… (+${s.length - n} chars)` : s;
