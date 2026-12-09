import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "./index.css";
import App from "./App.tsx";
import ErrorBoundary from "./components/ErrorBoundary.tsx";
import { applyTheme, loadTheme } from "./theme";
import { loadSettings, settingsSummary } from "./settings/settings";
import {
  installDiagnosticHooks,
  recordDiagnostic,
} from "./diagnostics/log";

// Theme before first paint: no dark flash on load (light is the default).
applyTheme(loadTheme());

// Step 12: local diagnostic log — uncaught errors and unhandled
// rejections are recorded here from the start, before React renders.
installDiagnosticHooks();
recordDiagnostic(
  "info",
  "app",
  `K3yCut started (${settingsSummary(loadSettings())})`,
);

const rootElement = document.getElementById("root");
if (rootElement === null) {
  throw new Error("K3yCut failed to start: #root element not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary appVersion="0.1.0">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
