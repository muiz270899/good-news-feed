import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
// theme.css is compiled to /assets/main.css by scripts/build.mjs and
// linked from index.html, so the design CSS ships exactly as written.

// Standalone entry point: no Muse shell, no account. The query client
// refetches on window focus and on the polling intervals set in App, so
// creations and deletions by other visitors reach this open page.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: true,
      retry: 1,
    },
  },
});

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("missing root element");
}

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
