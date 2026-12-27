// Dedicated loopback dev entry. The Postiz proxy, login and production routes stay untouched.
export default {
  devIndicators: false,
  logging: { incomingRequests: { ignore: [/^\/api\/workstation$/] } },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
          },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
    ];
  },
};
