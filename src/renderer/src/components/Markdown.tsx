import { memo, useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Check, Copy, CornerDownLeft } from 'lucide-react'
import { monaco } from '../monaco'
import { getEditor, openFile } from '../editor/workspace'
import { resolvePath } from '../store'

const aliases: Record<string, string> = { js: 'javascript', ts: 'typescript', py: 'python', sh: 'shell', bash: 'shell', zsh: 'shell', rb: 'ruby', rs: 'rust', 'c++': 'cpp', kt: 'kotlin', yml: 'yaml', md: 'markdown' }

export function CodeBlock({ code, lang, actions = true }: { code: string; lang: string; actions?: boolean }) {
  const [html, setHtml] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    let live = true
    const id = aliases[lang] || lang || 'plaintext'
    monaco.editor
      .colorize(code, id, { tabSize: 4 })
      .then((h) => live && setHtml(h))
      .catch(() => live && setHtml(null))
    return () => {
      live = false
    }
  }, [code, lang])

  const insert = () => {
    const ed = getEditor()
    if (!ed) return
    const sel = ed.getSelection()
    if (!sel) return
    ed.pushUndoStop()
    ed.executeEdits('chat', [{ range: sel, text: code, forceMoveMarkers: true }])
    ed.pushUndoStop()
    ed.focus()
  }

  return (
    <div className="codeblock">
      {actions && (
        <div className="codeblock-bar">
          <span>{lang || 'text'}</span>
          <button title="Insert at cursor" onClick={insert}>
            <CornerDownLeft size={12} /> Insert
          </button>
          <button
            title="Copy"
            onClick={() => {
              navigator.clipboard.writeText(code)
              setCopied(true)
              setTimeout(() => setCopied(false), 1200)
            }}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      )}
      {html ? <pre dangerouslySetInnerHTML={{ __html: html }} /> : <pre>{code}</pre>}
    </div>
  )
}

const FILE_REF = /^([\w./-]+\.[A-Za-z]{1,6})(?::(\d+))?$/

function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
          code: ({ className, children }) => {
            const raw = String(children ?? '')
            const lang = /language-([\w+-]+)/.exec(className || '')?.[1]
            if (lang || raw.includes('\n')) return <CodeBlock code={raw.replace(/\n$/, '')} lang={lang || ''} />
            const m = FILE_REF.exec(raw)
            if (m)
              return (
                <code className="file-ref" onClick={() => openFile(resolvePath(m[1]), { line: m[2] ? +m[2] : undefined })}>
                  {raw}
                </code>
              )
            return <code>{raw}</code>
          },
          pre: ({ children }) => <>{children}</>
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
}

export default memo(Markdown)
