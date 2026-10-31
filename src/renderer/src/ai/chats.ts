// Saves tutor chats per project folder so they survive restarts, and lets you switch between them.
import { get, set, uid, useStore, type ChatMeta } from '../store'
import { chatMeta, settle, withSnapshot } from '../../../core/chats'
import type { ChatSession } from '../../../core/types'

const NO_FOLDER = '__no_folder__'

let key: string | null = null // which project's chats are loaded
let sessions: ChatSession[] = []
let timer: number | undefined

const meta = (): ChatMeta[] => chatMeta(sessions)

function snapshot(): void {
  const { chat, history, chatId, chatBusy } = get()
  sessions = withSnapshot(sessions, { id: chatId, entries: chat, history, busy: chatBusy })
}

export async function flushChats(): Promise<void> {
  clearTimeout(timer)
  timer = undefined
  if (!key) return
  snapshot()
  set({ chatList: meta() })
  await window.api.saveChats(key, { version: 1, chats: sessions })
}

useStore.subscribe((st, prev) => {
  if (!key || (st.chat === prev.chat && st.history === prev.history)) return
  clearTimeout(timer)
  timer = window.setTimeout(flushChats, 600)
})

export async function loadChatsFor(root: string | null): Promise<void> {
  if (timer) await flushChats() // finish saving the previous project first
  key = null
  const k = root || NO_FOLDER
  const data = (await window.api.loadChats(k)) as { chats?: ChatSession[] } | null
  sessions = Array.isArray(data?.chats) ? data!.chats : []
  const latest = sessions[0]
  key = k
  set({
    chatList: meta(),
    chatId: latest?.id ?? uid(),
    chat: latest ? settle(latest.entries) : [],
    history: latest?.history ?? []
  })
}

export function startNewChat(): void {
  if (key && get().chat.length) snapshot()
  set({ chatId: uid(), chat: [], history: [], chatList: meta() })
}

export function switchChat(id: string): void {
  if (id === get().chatId) return
  if (get().chat.length) snapshot()
  const s = sessions.find((c) => c.id === id)
  if (!s) return
  set({ chatId: s.id, chat: settle(s.entries), history: s.history, chatList: meta() })
}

export async function deleteChat(id: string): Promise<void> {
  sessions = sessions.filter((c) => c.id !== id)
  if (get().chatId === id) set({ chatId: uid(), chat: [], history: [] })
  set({ chatList: meta() })
  if (key) await window.api.saveChats(key, { version: 1, chats: sessions })
}
