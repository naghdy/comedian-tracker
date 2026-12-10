import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { initGoogleAnalytics } from "./lib/analytics";
import { loadClarity } from "./lib/clarity";
import "./index.css";

initGoogleAnalytics(import.meta.env.VITE_GA_MEASUREMENT_ID, import.meta.env.PROD);
if (import.meta.env.PROD) loadClarity(import.meta.env.VITE_CLARITY_PROJECT_ID);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary
      fallback={
        <main
          className="app map-fallback"
          role="alert"
          style={{ minHeight: "100vh", gap: "12px" }}
        >
          <p>
            <strong>Something went wrong</strong>
          </p>
          <p>The page ran into an unexpected error. Try reloading.</p>
          <button
            type="button"
            className="btn"
            onClick={() => window.location.reload()}
          >
            Reload
          </button>
        </main>
      }
    >
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
