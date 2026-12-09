// Admin development with hot reload: Astro's dev server serves the pages, and proxies /api and /__local
// to the local Worker server, which restarts on its own when Worker code changes and reseeds its in-memory data.
// Admin pages are not session-gated here (the data APIs still are); use `npm run serve` to check the redirects.
import { spawn, spawnSync } from 'node:child_process';

const port = Number(process.env.PORT || 4321);
const apiPort = port + 1;
const astro = 'node_modules/astro/bin/astro.mjs';
const api = spawn(process.execPath, ['--watch', 'scripts/serve.mjs'], { stdio: 'inherit', env: { ...process.env, PORT: String(apiPort), LOCAL_SEED: '1' } });
const pages = spawn(process.execPath, [astro, 'dev', '--host', '127.0.0.1', '--port', String(port)], { stdio: 'inherit', env: { ...process.env, LOCAL_API: `http://127.0.0.1:${apiPort}` } });

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  api.kill('SIGTERM');
  pages.kill('SIGTERM');
  // Outside an interactive terminal Astro hands the dev server to a background process; end that one too.
  spawnSync(process.execPath, [astro, 'dev', 'stop'], { stdio: 'ignore' });
  process.exitCode = code;
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop());
api.on('exit', (code) => stop(code ?? 0));
// Exit code 0 while we are still running means Astro moved to the background; keep the API server up.
pages.on('exit', (code) => { if (code) stop(code); });
