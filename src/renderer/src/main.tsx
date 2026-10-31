import { createRoot } from 'react-dom/client'
import './monaco'
import '@xterm/xterm/css/xterm.css'
import './styles.css'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import { get, set } from './store'
import { runCommand } from './commands'
import { getEditor } from './editor/workspace'
import { monaco } from './monaco'

// Dev builds only: lets automated checks read and poke app state.
if (import.meta.env.DEV) Object.assign(window, { __agentide: { get, set, runCommand, getEditor, monaco } })

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary area="app">
    <App />
  </ErrorBoundary>
)
