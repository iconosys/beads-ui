import { fileURLToPath } from "node:url";
import babel from "@rolldown/plugin-babel";
import { memberConfig } from "@tailnet-app-kit/core/vite";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { declarationPath, liveClientDefines } from "./server/declaration.ts";

const coreSrc = fileURLToPath(new URL("../../plugins/beads-ui/core/src/", import.meta.url));
const clientSrc = fileURLToPath(new URL("./client/", import.meta.url));
const ganttCss = fileURLToPath(new URL("frappe-gantt.css", import.meta.resolve("frappe-gantt")));
const member = memberConfig({
  declaration: declarationPath,
  iconsDir: fileURLToPath(new URL("./icons", import.meta.url)),
});

export default defineConfig({
  ...member,
  root: fileURLToPath(new URL("./client", import.meta.url)),
  plugins: [
    ...(member.plugins ?? []),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
  ],
  define: liveClientDefines,
  experimental: {
    renderBuiltUrl(_filename, { hostType }) {
      return hostType === "js" ? { relative: true } : undefined;
    },
  },
  resolve: {
    alias: [
      { find: /^@beads-ui\/core$/, replacement: `${coreSrc}index.ts` },
      { find: /^@beads-ui\/core\/(.*)$/, replacement: `${coreSrc}$1` },
      { find: /^frappe-gantt\/frappe-gantt\.css$/, replacement: ganttCss },
      { find: /^@\/(.*)$/, replacement: `${clientSrc}$1` },
    ],
  },
  build: {
    assetsInlineLimit: 0,
    outDir: fileURLToPath(new URL("./dist/client", import.meta.url)),
    emptyOutDir: true,
  },
});
