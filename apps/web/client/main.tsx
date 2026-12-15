import "./trusted-types.ts";
import "./shell.css";
import "@sergeiwallace/beads-ui-web-ui/theme.css";
import "@sergeiwallace/beads-ui-web-ui/web-ui.css";
import "./app.css";
import "./palette-previews.css";
import { ToastProvider } from "@sergeiwallace/beads-ui-web-ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { App } from "./App.tsx";
import { applyPalette, readPalette } from "./palette-preference.ts";

applyPalette(readPalette());
const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root");
createRoot(root).render(
  <StrictMode>
    <ToastProvider>
      <TooltipProvider>
        <App />
      </TooltipProvider>
    </ToastProvider>
  </StrictMode>,
);
