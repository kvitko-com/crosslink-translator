import { readFileSync } from "node:fs";
const { version } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
export default {
  env: { NEXT_PUBLIC_CROSSLINK_VERSION: version },
  // The browser build never enters Emscripten's Node-only createRequire branch.
  webpack(config, { isServer, webpack }) {
    if (!isServer) {
      config.plugins.push(
        new webpack.IgnorePlugin({
          resourceRegExp: /^node:module$/,
          contextRegExp: /libopus-wasm.*generated/,
        }),
      );
    }
    return config;
  },
  output: "export",
  trailingSlash: true,
  devIndicators: false,
  images: { unoptimized: true },
  experimental: { cpus: 2 },
};
