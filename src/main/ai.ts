// OpenAI-compatible client. Runs in the main process so local servers (Ollama,
// LM Studio, vLLM...) work without CORS and API keys never touch the renderer.
// The work itself is in chat-stream.ts and core/openai.ts, shared with the VS Code extension.
import type { WebContents } from 'electron'
import type { ChatRequest, ChatStreamEvent, Provider } from '../shared/types'
import { loadSettings } from './settings'
import { abortChat, completeWith, modelsFor, streamChatTo } from './chat-stream'
import { abortFim } from './fim'

const find = (id: string) => loadSettings().providers.find((x) => x.id === id)

export async function streamChat(wc: WebContents, requestId: string, req: ChatRequest): Promise<void> {
  const send = (e: ChatStreamEvent) => !wc.isDestroyed() && wc.send('ai:chat:event', requestId, e)
  return streamChatTo(find(req.providerId), requestId, req, send)
}

// Cancels a chat request or an inline (FIM) suggestion
export function abort(requestId: string): void {
  abortChat(requestId)
  abortFim(requestId)
}

// One-shot completion used for inline (ghost text) suggestions.
export const complete = (requestId: string, req: ChatRequest): Promise<string> => completeWith(find(req.providerId), requestId, req)

export const listModels = (p: Provider): Promise<string[]> => modelsFor(p)
