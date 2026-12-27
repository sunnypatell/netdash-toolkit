// next takes a deployment id from vercel, but a static export then reloads the page on every link
const deployment = process.env.NEXT_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA
delete process.env.NEXT_DEPLOYMENT_ID

// kept in the environment because the build workers load this file again
process.env.NETDASH_BUILD ??= deployment || Date.now().toString(36)

/** @type {import('next').NextConfig} */
const nextConfig = {
  agentRules: false,
  output: "export",
  generateBuildId: () => process.env.NETDASH_BUILD,
  // ci runs `pnpm typecheck` as its own step
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
    // vercel's image service answers on every next.js site, and its free allowance is shared with other projects
    localPatterns: [],
  },
  trailingSlash: true,
  experimental: {
    agentUpgrade: false,
    // the free plan counts requests, so a page gets one file per layout and not two dozen shared ones
    turbopackChunking: {
      minChunkSize: 400_000,
      maxMergeChunkSize: 1_200_000,
      maxChunkSize: 1_200_000,
    },
  },
}

export default nextConfig
