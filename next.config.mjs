/** @type {import('next').NextConfig} */
const nextConfig = {
  /**
   * chromadb and its peer @chroma-core/default-embed are Node.js-only server
   * packages. Webpack must not try to bundle them for the browser/edge runtime.
   * We alias the problematic sub-dependency to false on the client bundle.
   */
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve.alias = {
        ...config.resolve.alias,
        // Prevent chromadb from being bundled client-side
        chromadb: false,
        "@chroma-core/default-embed": false,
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

  // Treat chromadb and ML dependencies as external packages (Node.js server only)
  experimental: {
    // Runs instrumentation.ts at server start (schedules the meeting-data retention sweep).
    instrumentationHook: true,
    serverComponentsExternalPackages: ["chromadb", "@chroma-core/default-embed", "@xenova/transformers", "onnxruntime-node", "pdf-parse"],
  },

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
