import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // The first boot of the in-memory Postgres (PGlite, WASM) can take 10-20 s on a cold machine.
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
