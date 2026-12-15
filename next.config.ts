import type { NextConfig } from "next";

import textureLock from "./assets/textures.lock.json";
import exploreEphemeris from "./public/ephemeris/manifest.json";

const nextConfig: NextConfig = {
  // All four corners of the full-screen simulator contain navigation controls.
  devIndicators: false,
  allowedDevOrigins: ["192.168.1.3"],
  async headers() {
    const immutableAssets = [
      ...[textureLock.current, ...textureLock.retained].map(({ version }) => `/textures/${version}/:file*`),
      exploreEphemeris.url,
    ];
    return immutableAssets.map(source => ({
      source,
      headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
    }));
  },
};

export default nextConfig;
