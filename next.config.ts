import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfkit loads its built-in AFM font metrics files relative to its own
  // __dirname at runtime (not via import/require) — bundling it (Turbopack's
  // default for server code) breaks that resolution. Excluding it from
  // bundling keeps Node's native module resolution, which pdfkit needs.
  // Surfaced by V5's dashboard PDF link, the first thing to exercise this
  // route through an actual running server rather than a direct function
  // call in tests/integration/invoice-pdf-route.test.ts.
  serverExternalPackages: ["pdfkit"],
};

export default nextConfig;
