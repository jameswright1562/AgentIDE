import * as vscode from "vscode";
import type { MemoryNode } from "./memory";

export const COMMANDS = {
  themeApply: "agentide.theme.apply",
  smoothEditor: "agentide.editor.smooth",
  connections: "agentide.connections",
  agentsConnect: "agentide.agents.connect",
  inlineConfigure: "agentide.inline.configure",
  journalExport: "agentide.journal.export",
  memoryAdd: "agentide.memory.add",
  memoryEdit: "agentide.memory.edit",
  memoryDelete: "agentide.memory.delete",
  memoryClear: "agentide.memory.clear",
  chatFocus: "agentide.chat.focus",
  chatNew: "agentide.chat.new",
  chatStop: "agentide.chat.stop",
  chatPickModel: "agentide.chat.pickModel",
  chatHistory: "agentide.chat.history",
  chatExport: "agentide.chat.export",
  chatAskSelection: "agentide.chat.askSelection",
  setApiKey: "agentide.setApiKey",
  clearApiKey: "agentide.clearApiKey",
  signIn: "agentide.signIn",
  checkSignIn: "agentide.checkSignIn",
  notesClear: "agentide.notes.clear",
  noteApply: "agentide.note.apply",
  noteCheck: "agentide.note.check",
  noteAsk: "agentide.note.ask",
  noteHint: "agentide.note.hint",
  noteReveal: "agentide.note.reveal",
  noteDismiss: "agentide.note.dismiss",
  planFocus: "agentide.plan.focus",
  planActivate: "agentide.plan.activate",
  planGoToStep: "agentide.plan.goToStep",
  planNext: "agentide.plan.next",
  planBack: "agentide.plan.back",
  planShowMe: "agentide.plan.showMe",
  planCheck: "agentide.plan.check",
  planMake: "agentide.plan.make",
  planExport: "agentide.plan.export",
  planDelete: "agentide.plan.delete",
  planOpenFile: "agentide.plan.openFile",
  logShow: "agentide.log.show",
  setContext: "setContext",
  openSettings: "workbench.action.openSettings",
  revertAndCloseActiveEditor: "workbench.action.revertAndCloseActiveEditor",
  closeAllEditors: "workbench.action.closeAllEditors",
  diff: "vscode.diff",
} as const;

export type NoteCommandArg =
  | string
  | vscode.CommentThread
  | { thread?: vscode.CommentThread; text?: string }
  | undefined;

interface CommandMap {
  [COMMANDS.themeApply]: { args: []; result: void };
  [COMMANDS.smoothEditor]: { args: []; result: void };
  [COMMANDS.connections]: { args: []; result: void };
  [COMMANDS.agentsConnect]: { args: []; result: void };
  [COMMANDS.inlineConfigure]: { args: []; result: void };
  [COMMANDS.journalExport]: { args: []; result: void };
  [COMMANDS.memoryAdd]: { args: []; result: void };
  [COMMANDS.memoryEdit]: { args: [node?: MemoryNode]; result: void };
  [COMMANDS.memoryDelete]: { args: [node?: MemoryNode]; result: void };
  [COMMANDS.memoryClear]: { args: []; result: void };
  [COMMANDS.chatFocus]: { args: []; result: void };
  [COMMANDS.chatNew]: { args: []; result: void };
  [COMMANDS.chatStop]: { args: []; result: void };
  [COMMANDS.chatPickModel]: { args: []; result: void };
  [COMMANDS.chatHistory]: { args: []; result: void };
  [COMMANDS.chatExport]: { args: []; result: void };
  [COMMANDS.chatAskSelection]: { args: []; result: void };
  [COMMANDS.setApiKey]: { args: []; result: void };
  [COMMANDS.clearApiKey]: { args: []; result: void };
  [COMMANDS.signIn]: { args: []; result: void };
  [COMMANDS.checkSignIn]: { args: []; result: void };
  [COMMANDS.notesClear]: { args: []; result: void };
  [COMMANDS.noteApply]: { args: [arg: NoteCommandArg]; result: void };
  [COMMANDS.noteCheck]: { args: [arg: NoteCommandArg]; result: void };
  [COMMANDS.noteAsk]: { args: [arg: NoteCommandArg]; result: void };
  [COMMANDS.noteHint]: { args: [arg: NoteCommandArg]; result: void };
  [COMMANDS.noteReveal]: { args: [arg: NoteCommandArg]; result: void };
  [COMMANDS.noteDismiss]: { args: [arg: NoteCommandArg]; result: void };
  [COMMANDS.planFocus]: { args: []; result: void };
  [COMMANDS.planActivate]: { args: [id: string]; result: void };
  [COMMANDS.planGoToStep]: {
    args: [index: number, planId?: string];
    result: void;
  };
  [COMMANDS.planNext]: { args: []; result: void };
  [COMMANDS.planBack]: { args: []; result: void };
  [COMMANDS.planShowMe]: { args: []; result: void };
  [COMMANDS.planCheck]: { args: []; result: void };
  [COMMANDS.planMake]: { args: []; result: void };
  [COMMANDS.planExport]: { args: []; result: string | undefined };
  [COMMANDS.planDelete]: { args: []; result: void };
  [COMMANDS.planOpenFile]: { args: [path: string]; result: void };
  [COMMANDS.logShow]: { args: []; result: void };
  [COMMANDS.setContext]: { args: [key: string, value: unknown]; result: void };
  [COMMANDS.openSettings]: { args: [query?: string]; result: void };
  [COMMANDS.revertAndCloseActiveEditor]: { args: []; result: void };
  [COMMANDS.closeAllEditors]: { args: []; result: void };
  [COMMANDS.diff]: {
    args: [left: vscode.Uri, right: vscode.Uri, title: string];
    result: void;
  };
}

export type CommandId = keyof CommandMap;
type CommandArgs<K extends CommandId> = CommandMap[K]["args"];
type CommandResult<K extends CommandId> = CommandMap[K]["result"];

export function executeCommand<K extends CommandId>(
  command: K,
  ...args: CommandArgs<K>
): Thenable<CommandResult<K>> {
  return vscode.commands.executeCommand<CommandResult<K>>(command, ...args);
}

export function registerCommand<K extends CommandId>(
  command: K,
  handler: (...args: CommandArgs<K>) => unknown,
): vscode.Disposable {
  return vscode.commands.registerCommand(command, handler);
}
