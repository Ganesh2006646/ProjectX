const apiProxy = process.env.API_PROXY_TARGET;

export default {
  poweredByHeader: false,
  async rewrites() {
    return apiProxy ? [{ source: "/backend/:path*", destination: `${new URL(apiProxy).origin}/:path*` }] : [];
  },
};
