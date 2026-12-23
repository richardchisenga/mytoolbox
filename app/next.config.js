/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  images: {
    domains: ['mytoolbox-1.onrender.com'],
  },
  // Optional: Use standalone output for smaller builds
  output: 'standalone',
};

module.exports = nextConfig;
