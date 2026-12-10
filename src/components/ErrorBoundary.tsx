import { Component, type ErrorInfo, type ReactNode } from "react";
import { clearStoredUserShows } from "../lib/storage";

type Props = {
  fallback?: ReactNode;
  children: ReactNode;
  onError?: (error: Error, info: ErrorInfo) => void;
};

type State = {
  hasError: boolean;
};

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Uncaught render error:", error, info);
    this.props.onError?.(error, info);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleResetAndReload = () => {
    clearStoredUserShows();
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.props.fallback !== undefined) {
      return this.props.fallback;
    }

    return (
      <main className="error-boundary" role="alert">
        <div className="error-boundary-card">
          <h1>Something went wrong</h1>
          <p>
            The page ran into an unexpected error. Try reloading, or clear saved
            local nights if the problem keeps happening.
          </p>
          <div className="form-actions">
            <button type="button" className="btn" onClick={this.handleReload}>
              Reload page
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={this.handleResetAndReload}
            >
              Clear saved nights &amp; reload
            </button>
          </div>
        </div>
      </main>
    );
  }
}
