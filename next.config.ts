import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // SheetJS and the Anthropic SDK run server-side only.
  serverExternalPackages: [],
};

export default nextConfig;
