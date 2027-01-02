import path from "node:path";
import { defineConfig } from "vitest/config";

const shim = (name: string) => path.resolve(import.meta.dirname, "desktop/shims", name);

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\//, replacement: path.resolve(import.meta.dirname, "src") + "/" },
      { find: /^next\/server$/, replacement: shim("next-server.ts") },
      { find: /^next\/headers$/, replacement: shim("next-headers.ts") },
      { find: /^next\/navigation$/, replacement: shim("next-navigation.ts") },
      // There's no Next.js here, so a stray one higher up the disk mustn't be found. The app's next/link moves the
      // in-app router, which needs a window; tests get a plain link.
      { find: /^next\/link$/, replacement: shim("next-link-node.tsx") },
      { find: /^next\/image$/, replacement: shim("next-image.tsx") },
      { find: /^next\/dynamic$/, replacement: shim("next-dynamic.tsx") },
      { find: /^next$/, replacement: shim("next.ts") },
    ],
  },
  test: {
    include: ["src/**/*.test.ts", "desktop/**/*.test.ts", "scripts/**/*.test.ts"], environment: "node",
    // Face conversion and map-area tests do real work; on a busy machine or a small CI runner they pass 5 s.
    testTimeout: 30_000, hookTimeout: 30_000,
    // Temp folders the tests make go in one folder per run, deleted when the run ends.
    globalSetup: ["scripts/vitest-temp.ts"],
  },
});
