/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  allowedDevOrigins: ["*.*.*.*"],
  // The floating "N" badge in `next dev` sits over the sidebar footer; keep the
  // dev instance (Posterama-Test) looking like production.
  devIndicators: false,
}

export default nextConfig
