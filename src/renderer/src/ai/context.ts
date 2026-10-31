// Builds the system prompt: who the tutor is, how to use its tools, and a live snapshot of the
// workspace. The logic is in src/core/context.ts (shared with the VS Code extension).
import { fileList as list, repoInstructions as instructions, systemPrompt as prompt } from '../../../core/context'
import { appHost } from '../host'

export { numbered } from '../../../core/context'

export const fileList = () => list(appHost)
export const repoInstructions = () => instructions(appHost)
export const systemPrompt = (useTools: boolean) => prompt(appHost, useTools)
