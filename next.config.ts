import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Kept off on purpose: every API route here is dynamic (database + auth),
  // and the classic model is simpler to reason about.
  cacheComponents: false,
  // /evals reads these files at run time, so they must be part of its deployment.
  outputFileTracingIncludes: { "/evals": ["./evals/results/*.json", "./evals/tests-summary.json"] },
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
