import path from "node:path";
import type { NextConfig } from "next";

const root = path.join(__dirname, "..");

const config: NextConfig = {
  transpilePackages: ["@underpar/core", "@underpar/sdk"],
  outputFileTracingRoot: root,
  turbopack: { root },
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
