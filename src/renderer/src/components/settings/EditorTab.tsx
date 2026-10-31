// Settings > Editor: font, tab size, minimap, language servers, inferred types and word wrap.
import type { Settings } from '@shared/types'

export default function EditorTab({ s, setS }: { s: Settings; setS: (s: Settings) => void }) {
  return (
    <>
      <div className="row2">
        <label>
          Font size
          <input type="number" min={9} max={28} value={s.editor.fontSize} onChange={(e) => setS({ ...s, editor: { ...s.editor, fontSize: +e.target.value } })} />
        </label>
        <label>
          Tab size
          <input type="number" min={1} max={8} value={s.editor.tabSize} onChange={(e) => setS({ ...s, editor: { ...s.editor, tabSize: +e.target.value } })} />
        </label>
      </div>
      <label>
        Font family
        <input value={s.editor.fontFamily} onChange={(e) => setS({ ...s, editor: { ...s.editor, fontFamily: e.target.value } })} />
      </label>
      <label className="check">
        <input type="checkbox" checked={s.editor.minimap} onChange={(e) => setS({ ...s, editor: { ...s.editor, minimap: e.target.checked } })} />
        <span>Show minimap</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={s.editor.languageServers !== false} onChange={(e) => setS({ ...s, editor: { ...s.editor, languageServers: e.target.checked } })} />
        <span>
          Language servers <small>Autocomplete, errors as you type, ⌘-click to go to a definition, docs on hover and quick fixes, for Swift (Xcode's sourcekit-lsp) and TypeScript / JavaScript.</small>
        </span>
      </label>
      <label className="check">
        <input type="checkbox" checked={s.editor.inlayHints !== false} onChange={(e) => setS({ ...s, editor: { ...s.editor, inlayHints: e.target.checked } })} />
        <span>
          Show inferred types <small>Faint labels such as <code>: Double</code> after names, showing the type the language worked out for you.</small>
        </span>
      </label>
      <label className="check">
        <input type="checkbox" checked={s.editor.wordWrap} onChange={(e) => setS({ ...s, editor: { ...s.editor, wordWrap: e.target.checked } })} />
        <span>Word wrap</span>
      </label>
    </>
  )
}
