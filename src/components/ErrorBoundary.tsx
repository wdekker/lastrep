import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Copy, RefreshCw } from 'lucide-react';
import { formatDiagnosticReport, logDiagnostic } from '../services/diagnostics';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
  copied: boolean;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    error: null,
    copied: false,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logDiagnostic('app', 'error', 'Uncaught UI error', {
      error: error.message.slice(0, 160),
      stack: info.componentStack?.slice(0, 160),
    });
  }

  private handleCopyDiagnostics = async () => {
    try {
      await navigator.clipboard.writeText(formatDiagnosticReport());
      this.setState({ copied: true });
    } catch {
      this.setState({ copied: false });
    }
  };

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg px-4 text-fg">
        <div className="w-full max-w-sm space-y-4 rounded-3xl border border-danger/40 bg-surface p-5 text-center shadow-xl">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-danger/15 text-danger">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-fg">
              Something went wrong
            </h1>
            <p className="mt-1 text-xs text-muted">
              Your logged workouts remain safely stored on your device.
            </p>
            <p className="mt-2 rounded-xl bg-surface-2 px-3 py-2 font-mono text-[11px] text-danger">
              {this.state.error.message || 'Unexpected error'}
            </p>
          </div>
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-accent text-sm font-bold text-accent-fg active:scale-[0.98]"
            >
              <RefreshCw className="h-4 w-4" />
              Reload App
            </button>
            <button
              type="button"
              onClick={this.handleCopyDiagnostics}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-2xl border border-border bg-surface-2 text-xs font-semibold text-fg active:scale-[0.98]"
            >
              <Copy className="h-3.5 w-3.5 text-accent" />
              {this.state.copied
                ? 'Diagnostic Log Copied!'
                : 'Copy Diagnostic Log'}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
