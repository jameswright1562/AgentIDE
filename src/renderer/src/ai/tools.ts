// Tools the tutor can call. The definitions and implementations live in src/core/tools.ts (shared
// with the VS Code extension); here they run against the app's editor.
import { runTool as run } from '../../../core/tools'
import { appHost } from '../host'

export { toolDefs, extractNoteTags } from '../../../core/tools'
export type { ToolOutcome } from '../../../core/types'

export const runTool = (name: string, rawArgs: string) => run(appHost, name, rawArgs)
