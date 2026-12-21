import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Kept off on purpose: every API route here is dynamic (database + auth),
  // and the classic model is simpler to reason about.
  cacheComponents: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
