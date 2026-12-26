import { defineConfig } from "rolldown"

// all inlined: the app ships no node_modules, and a sandboxed preload cannot require another file
export default defineConfig(
  ["main", "preload"].map((entry, index) => ({
    input: { [entry]: `electron/${entry}.ts` },
    platform: "node",
    tsconfig: "electron/tsconfig.json",
    external: ["electron"],
    output: {
      dir: "dist-electron",
      format: "cjs",
      sourcemap: true,
      cleanDir: index === 0,
      entryFileNames: "[name].js",
    },
  }))
)
