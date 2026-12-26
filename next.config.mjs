/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "export",
  // ci runs `pnpm typecheck` as its own step
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  trailingSlash: true,
}

export default nextConfig
