import { fileURLToPath } from "node:url";

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  async rewrites() {
    const backend = process.env.SMARTQUEUE_TEST_GALLERY_API_ORIGIN ?? "";
    if (process.env.NODE_ENV !== "development" ||
        process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_TEST_MEDIA_GALLERY !== "true" ||
        !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(backend)) return [];
    return ["/api/v1/businesses/:id/profile", "/api/v1/businesses/:id/branches",
      "/api/v1/schedule/catalog", "/api/v1/businesses/:id/test-gallery",
      "/api/v1/businesses/:id/test-gallery/:media"].map(source=>({source,destination:backend+source}));
  },
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self)" },
    ] }];
  },
  turbopack: { root: fileURLToPath(new URL("../../", import.meta.url)) },
};

export default nextConfig;
