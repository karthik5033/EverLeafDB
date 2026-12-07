import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // Inspections can attach one of the bundled sample photos; the server reads it from public/,
  // which Vercel does not ship inside functions unless it is traced in explicitly.
  outputFileTracingIncludes: {
    "/api/inspections": ["./public/images/**/*", "./public/specimen_*.jpg"],
  },
};

export default nextConfig;
