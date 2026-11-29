import { Component, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Catches render-time errors so a single component crash cannot blank the whole
 * office UI. Shows the error and offers a reload.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  render(): ReactNode {
    const { error } = this.state;
    if (error) {
      return (
        <div style={{ padding: 24, color: '#e8e8e8', fontFamily: 'monospace' }}>
          <h1 style={{ fontSize: 16 }}>Something went wrong</h1>
          <pre
            style={{
              whiteSpace: 'pre-wrap',
              color: '#f88',
              background: '#1a1c22',
              padding: 12,
              border: '1px solid #333',
            }}
          >
            {error.message}
          </pre>
          <button type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
