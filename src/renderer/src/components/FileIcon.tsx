import { File, FileCode2, FileJson, FileText, Folder, FolderOpen, Image, Settings2 } from 'lucide-react'

const colors: Record<string, string> = {
  swift: '#f97b4f', py: '#5aa9e6', js: '#f0d84a', mjs: '#f0d84a', ts: '#4f8ef7', tsx: '#4f8ef7', jsx: '#5ad1e6', go: '#5ad1c5', rs: '#e08a5a',
  rb: '#e05a6b', c: '#8fa8ff', h: '#8fa8ff', cpp: '#8fa8ff', java: '#e0a35a', kt: '#b07cf7', html: '#f07a4f', css: '#5aa9e6', scss: '#e06bb0',
  json: '#d6c45a', md: '#9aa5c0', sh: '#6fdc8c', yml: '#c792ea', yaml: '#c792ea', toml: '#c792ea', php: '#8f8ff7', lua: '#5a7bf7'
}

export default function FileIcon({ name, dir, open }: { name: string; dir?: boolean; open?: boolean }) {
  if (dir) return open ? <FolderOpen size={15} className="ficon" color="#8fa8ff" /> : <Folder size={15} className="ficon" color="#8fa8ff" />
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : ''
  const color = colors[ext] || '#7d879e'
  if (ext === 'json') return <FileJson size={15} className="ficon" color={color} />
  if (ext === 'md' || ext === 'txt') return <FileText size={15} className="ficon" color={color} />
  if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'].includes(ext)) return <Image size={15} className="ficon" color="#c792ea" />
  if (['yml', 'yaml', 'toml', 'ini', 'plist'].includes(ext) || name.startsWith('.')) return <Settings2 size={15} className="ficon" color={color} />
  if (colors[ext]) return <FileCode2 size={15} className="ficon" color={color} />
  return <File size={15} className="ficon" color={color} />
}
