// The provider presets offered by "Add a provider", and helpers that tell the kinds of provider apart.
import type { Provider } from '@shared/types'

export const PRESETS: { name: string; baseUrl: string; kind?: Provider['kind'] }[] = [
  { name: 'Claude (your subscription)', baseUrl: '', kind: 'claude-subscription' },
  { name: 'ChatGPT (your subscription)', baseUrl: '', kind: 'chatgpt-subscription' },
  { name: 'llama.cpp FIM (local)', baseUrl: 'http://127.0.0.1:8012', kind: 'llamacpp-fim' },
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
  { name: 'Anthropic (OpenAI-compatible)', baseUrl: 'https://api.anthropic.com/v1' },
  { name: 'Google Gemini (OpenAI-compatible)', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
  { name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1' },
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1' },
  { name: 'Together AI', baseUrl: 'https://api.together.xyz/v1' },
  { name: 'xAI', baseUrl: 'https://api.x.ai/v1' },
  { name: 'Ollama (local)', baseUrl: 'http://localhost:11434/v1' },
  { name: 'LM Studio (local)', baseUrl: 'http://localhost:1234/v1' },
  { name: 'Custom', baseUrl: 'http://localhost:8000/v1' }
]

export const isFim = (p?: Provider) => p?.kind === 'llamacpp-fim'
export const isSub = (p?: Provider) => p?.kind === 'claude-subscription' || p?.kind === 'chatgpt-subscription'
