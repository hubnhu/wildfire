import { defineConfig } from 'astro/config';

// Set by `npm run dev:admin` only: send API calls to the local Worker server.
const localApi = process.env.LOCAL_API;

export default defineConfig({
  site: 'https://wildfire.hubn.com',
  output: 'static',
  trailingSlash: 'never',
  build: { format: 'directory' },
  devToolbar: { enabled: false },
  ...(localApi ? { vite: { server: { proxy: Object.fromEntries(['/api', '/__local'].map((path) => [path, { target: localApi, xfwd: true }])) } } } : {}),
});
