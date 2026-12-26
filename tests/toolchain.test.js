import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// Resolve the exact dependency seen by each consumer, including nested copies.
const from = (parent, name) => createRequire(parent.resolve(name));
const builder = from(from(createRequire(import.meta.url), 'electron-builder'), 'app-builder-lib');
const root = fileURLToPath(new URL('../', import.meta.url));

test('packager dependency overrides preserve file selection and version checks', () => {
  const { Minimatch } = builder('minimatch');
  const pattern = new Minimatch('dist/**/*', { dot: true });
  assert.ok(pattern.set[0].length); // app-builder-lib checks this to detect magic.
  assert.equal(pattern.match('dist', true), true);
  assert.equal(pattern.match('dist/assets/bundle.js'), true);
  assert.equal(pattern.match('tests/game.test.js'), false);
  assert.equal(new Minimatch('!node_modules/**/*').negate, true);
  const universal = from(builder, '@electron/universal');
  assert.ok(universal('minimatch').minimatch('resources/app.asar', '*.asar', { matchBase: true }));
  const pkg = createRequire(import.meta.url)('../package.json');
  assert.ok(builder('semver').valid(pkg.devDependencies.electron));
  assert.ok(builder('semver').satisfies(process.version, pkg.engines.node));
});

test('packager tar archives support both file and streaming extraction with strip', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'duel-pack-'));
  const file = join(dir, 'app.tar');
  const manifest = join(dir, 'package.json');
  t.after(async () => {
    await rm(file, { force: true });
    await rm(manifest, { force: true });
    await rmdir(dir);
  });
  const tar = builder('tar');
  const rebuild = from(builder, '@electron/rebuild');
  const runner = rebuild('node-gyp')();
  runner.parseArgv(['node', 'node-gyp', 'configure', 'build']);
  assert.deepEqual(runner.todo.map(task => task.name), ['configure', 'build']);
  const gyp = from(rebuild, 'node-gyp');
  await tar.create({ file, cwd: root, prefix: 'duel', portable: true }, ['package.json']);
  const expected = await readFile(join(root, 'package.json'), 'utf8');
  await tar.extract({ file, cwd: dir, strip: 1 });
  assert.equal(await readFile(manifest, 'utf8'), expected);
  await rm(manifest);
  // node-gyp 13.2 passes a byte iterator to tar 8 and hashes the full stream.
  const source = createReadStream(file);
  try {
    await gyp('tar').extract({
      input: source.iterator({ destroyOnReturn: false }),
      cwd: dir, strip: 1, filter: name => name.endsWith('package.json')
    });
    await finished(source.resume());
  } finally {
    source.destroy();
  }
  assert.equal(await readFile(manifest, 'utf8'), expected);
});
