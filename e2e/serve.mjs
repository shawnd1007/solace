import { access, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createNotesServer } from '../server.mjs';

await access(new URL('../dist/index.html', import.meta.url)).catch(() => {
  throw new Error('Build the frontend with npm run build before running Playwright.');
});

const temporaryRoot = await realpath(tmpdir());
const dataDir = await mkdtemp(join(temporaryRoot, 'solace-browser-test-'));
const server = createNotesServer({ dataDir, password: '', appOrigin: '', seedExamples: true });

async function cleanFixture() {
  const resolved = await realpath(dataDir);
  if (dirname(resolved) === temporaryRoot && resolved.startsWith(join(temporaryRoot, 'solace-browser-test-'))) {
    await rm(resolved, { recursive: true, force: true });
  }
}

server.on('error', async (error) => {
  console.error(error);
  process.exitCode = 1;
  await cleanFixture();
});
server.listen(8797, '127.0.0.1');
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => { void cleanFixture(); }));
}
