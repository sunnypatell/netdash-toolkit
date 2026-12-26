import { defineConfig } from "vitest/config"
import react from "@vitejs/plugin-react"

export default defineConfig({
  resolve: { tsconfigPaths: true },
  // tsconfig sets jsx: preserve for next, so tests need their own transform
  plugins: [react()],
  test: {
    // ci runs in utc, where every local-time and dst assertion would pass for free
    env: { TZ: "America/Toronto" },
    testTimeout: 20_000,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: ["tests/unit/**/*.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "components",
          environment: "happy-dom",
          include: ["tests/components/**/*.test.tsx"],
          setupFiles: ["tests/components/setup.ts"],
        },
      },
    ],
  },
})
