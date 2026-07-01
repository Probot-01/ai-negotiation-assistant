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
    serverComponentsExternalPackages: ["chromadb", "@chroma-core/default-embed", "@xenova/transformers", "onnxruntime-node"],
  },
};

export default nextConfig;
