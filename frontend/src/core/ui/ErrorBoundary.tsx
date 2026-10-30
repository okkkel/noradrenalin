import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

/**
 * Top-level error boundary. Prevents a render error in one feature from
 * blanking the whole application; shows a recoverable fallback instead.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // eslint-disable-next-line no-console
    console.error('ErrorBoundary caught:', error, info);
  }

  handleReset = (): void => {
    this.setState({ hasError: false, error: null });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        this.props.fallback ?? (
          <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-surface p-6 text-center">
            <h1 className="text-heading-md text-text-primary">Something went wrong</h1>
            <p className="text-body-sm text-text-secondary">
              {this.state.error?.message ?? 'Unknown error'}
            </p>
            <button
              className="rounded-lg bg-primary px-4 py-2 text-body-sm text-white"
              onClick={this.handleReset}
              type="button"
            >
              Try again
            </button>
          </div>
        )
      );
    }
    return this.props.children;
  }
}
