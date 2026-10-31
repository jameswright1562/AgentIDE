// Tools that look at and add to the workspace: open, read, list, search and create files.
import { numbered, fileList } from "../context";
import type { ToolHandler } from "./types";

export const fileTools: Record<string, ToolHandler> = {
  open_file: async ({ host, a, path, r }) => {
    if (!(await host.exists(path)))
      return {
        ok: false,
        label: `Couldn't find ${a.path}`,
        result: `Error: ${a.path} does not exist.`,
      };
    if (!(await host.openFile(path, { line: a.line, focus: false })))
      return {
        ok: false,
        label: `Couldn't open ${r(path)}`,
        result: `Error: ${a.path} exists but couldn't be opened in the editor (a folder, or not a text file).`,
      };
    return {
      ok: true,
      label: `Opened ${r(path)}${a.line ? ":" + a.line : ""}`,
      result: "Opened.",
      path,
      line: a.line,
    };
  },
  read_file: async ({ host, a, path, r }) => {
    const text = await host.readText(path);
    const lines = text.split("\n");
    const s = Math.max(1, a.start_line || 1);
    const e = Math.min(lines.length, a.end_line || lines.length);
    return {
      ok: true,
      label: `Read ${r(path)}`,
      result: numbered(lines.slice(s - 1, e).join("\n"), s),
      path,
    };
  },
  list_files: async ({ host }) => {
    const files = await fileList(host);
    return {
      ok: true,
      label: "Listed files",
      result: files.join("\n") || "(empty)",
    };
  },
  search_code: async ({ host, a, folders, r }) => {
    const hits = folders.length ? await host.search(String(a.query)) : [];
    return {
      ok: true,
      label: `Searched for “${a.query}”`,
      result:
        hits
          .slice(0, 80)
          .map((h) => `${r(h.path)}:${h.line}: ${h.text.trim()}`)
          .join("\n") || "No matches.",
    };
  },
  create_file: async ({ host, a, path, folders, r }) => {
    if (!folders.length)
      return {
        ok: false,
        label: "No folder open",
        result:
          "Error: no folder is open. Ask the user to open or create a project.",
      };
    if (await host.exists(path))
      return {
        ok: false,
        label: `${a.path} already exists`,
        result: "Error: file exists. Choose another name or use edit_file.",
      };
    await host.createFile(path, String(a.content ?? ""));
    await host.openFile(path, { line: 1, focus: false });
    return {
      ok: true,
      label: `Created ${r(path)}`,
      result: "Created and opened.",
      path,
      line: 1,
    };
  },
};
