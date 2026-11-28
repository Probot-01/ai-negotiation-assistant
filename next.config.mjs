/** @type {import('next').NextConfig} */
const nextConfig = {
  /**
   * chromadb and the local embedding stack are Node.js-only server
   * packages. Webpack must not try to bundle them for the browser/edge runtime.
   * We alias the problematic sub-dependency to false on the client bundle.
   */
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve.alias = {
        ...config.resolve.alias,
        // Prevent chromadb from being bundled client-side
        chromadb: false,
        "@huggingface/transformers": false,
        // Also exclude other node-only modules that leak through
        "onnxruntime-node": false,
      };
    } else {
      config.externals.push({
        'onnxruntime-node': 'commonjs onnxruntime-node',
        'sharp': 'commonjs sharp',
      });
    }

    // Ignore binary .node files in webpack processing
    config.module.rules.push({
      test: /\.node$/,
      use: 'node-loader',
    });

    return config;
  },

  // Treat chromadb and ML dependencies as external packages (Node.js server only).
  // instrumentation.ts (the meeting-data retention sweep) runs by default since Next.js 15.
  serverExternalPackages: ["chromadb", "@huggingface/transformers", "onnxruntime-node", "sharp", "pdf-parse"],

  // Basic hardening headers. The microphone is only needed by this app's own pages.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
