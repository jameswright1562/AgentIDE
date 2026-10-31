import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RotateCw, RefreshCw } from 'lucide-react'

interface Props {
  area: string // e.g. "AI tutor", shown in the message
  compact?: boolean
  children?: ReactNode
}

// Catches a crash in one part of the window and shows it there, instead of blanking the whole app.
export default class ErrorBoundary extends Component<Props, { error: Error | null; showDetails: boolean }> {
  state = { error: null as Error | null, showDetails: false }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[${this.props.area}] crashed:`, error, info.componentStack)
  }

  render() {
    const { error, showDetails } = this.state
    if (!error) return this.props.children
    return (
      <div className={'crash' + (this.props.compact ? ' compact' : '')}>
        <AlertTriangle size={this.props.compact ? 14 : 22} />
        <div className="crash-body">
          <b>The {this.props.area} hit an error.</b>
          <span className="crash-msg">{error.message}</span>
          {showDetails && <pre>{error.stack}</pre>}
          <div className="crash-actions">
            <button className="btn small primary" onClick={() => this.setState({ error: null, showDetails: false })}>
              <RotateCw size={12} /> Try again
            </button>
            <button className="btn small" onClick={() => location.reload()}>
              <RefreshCw size={12} /> Reload window
            </button>
            {!this.props.compact && (
              <button className="btn small" onClick={() => this.setState({ showDetails: !showDetails })}>
                {showDetails ? 'Hide details' : 'Details'}
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }
}
