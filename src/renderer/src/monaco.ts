import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import JsonWorker from 'monaco-editor/language/json/json.worker?worker'
import CssWorker from 'monaco-editor/language/css/css.worker?worker'
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker'
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker'

self.MonacoEnvironment = {
  getWorker(_id: string, label: string) {
    if (label === 'json') return new JsonWorker()
    if (label === 'css' || label === 'scss' || label === 'less') return new CssWorker()
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new HtmlWorker()
    if (label === 'typescript' || label === 'javascript') return new TsWorker()
    return new EditorWorker()
  }
}

monaco.editor.defineTheme('agentide-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '6b7489', fontStyle: 'italic' },
    { token: 'keyword', foreground: 'c792ea' },
    { token: 'string', foreground: 'a5d6a7' },
    { token: 'number', foreground: 'f78c6c' },
    { token: 'type', foreground: '82aaff' },
    { token: 'type.identifier', foreground: '82aaff' },
    { token: 'identifier', foreground: 'd6deeb' },
    { token: 'delimiter', foreground: '89ddff' },
    { token: 'operator', foreground: '89ddff' },
    { token: 'attribute', foreground: 'ffcb6b' },
    { token: 'tag', foreground: 'f07178' }
  ],
  colors: {
    'editor.background': '#0f131b',
    'editor.foreground': '#d6deeb',
    'editorLineNumber.foreground': '#3a4256',
    'editorLineNumber.activeForeground': '#9aa5c0',
    'editor.lineHighlightBackground': '#161c28',
    'editor.lineHighlightBorder': '#00000000',
    'editor.selectionBackground': '#2d3c63',
    'editor.inactiveSelectionBackground': '#232d47',
    'editorCursor.foreground': '#8fa8ff',
    'editorIndentGuide.background1': '#1c2331',
    'editorIndentGuide.activeBackground1': '#2e3850',
    'editorWhitespace.foreground': '#262d3d',
    'editorGutter.background': '#0f131b',
    'editorWidget.background': '#151a25',
    'editorWidget.border': '#262e40',
    'editorSuggestWidget.background': '#151a25',
    'editorSuggestWidget.border': '#262e40',
    'editorSuggestWidget.selectedBackground': '#24304d',
    'editorHoverWidget.background': '#151a25',
    'editorHoverWidget.border': '#262e40',
    'editorGhostText.foreground': '#6f7ca0',
    'minimap.background': '#0f131b',
    'scrollbarSlider.background': '#ffffff14',
    'scrollbarSlider.hoverBackground': '#ffffff22',
    'scrollbarSlider.activeBackground': '#ffffff30',
    'editorOverviewRuler.border': '#00000000',
    'editorBracketMatch.background': '#2d3c6380',
    'editorBracketMatch.border': '#5a6fb0'
  }
})

// Swift module interfaces (opened by go-to-definition) are Swift source too.
monaco.languages.register({ id: 'swift', extensions: ['.swiftinterface'] })

// ---- Monaco's built-in TypeScript / JavaScript help (a web worker that sees one file at a time)

const tsDefaults = [monaco.typescript.typescriptDefaults, monaco.typescript.javascriptDefaults]
const tsOriginal = tsDefaults.map((d) => ({ modes: d.modeConfiguration, diagnostics: d.getDiagnosticsOptions() }))
const tsNone = Object.fromEntries(Object.keys(tsOriginal[0].modes).map((k) => [k, false]))
let tsStarted = false
for (const id of ['typescript', 'javascript']) monaco.languages.onLanguage(id, () => (tsStarted = true))

// Has Monaco already read its settings for these languages? (After that, only the diagnostics can change.)
export const builtInTypeScriptStarted = () => tsStarted

export function setBuiltInTypeScript(on: boolean): void {
  tsDefaults.forEach((d, i) => {
    d.setModeConfiguration(on ? tsOriginal[i].modes : tsNone)
    d.setDiagnosticsOptions(on ? tsOriginal[i].diagnostics : { noSyntaxValidation: true, noSemanticValidation: true, noSuggestionDiagnostics: true })
  })
}

export { monaco }
