import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { createTestRenderer } from '@opentui/core/testing';
import { libc, openScreen, runOutside } from '../src/screen.mjs';

test('libc names the C library of Linux only', () => {
  if (process.platform !== 'linux') assert.equal(libc(), null);
  else assert.equal(libc(), execFileSync('sh', ['-c', 'ldd --version 2>&1 || true'], {encoding: 'utf8'}).includes('musl') ? 'musl' : 'glibc');
});

test('a screen needs a terminal', async () => {
  await assert.rejects(openScreen({input: {isTTY: false}, output: {isTTY: true}}), {message: 'Run it in a terminal.'});
  await assert.rejects(openScreen({input: {isTTY: true}, output: {}}), {message: 'Run it in a terminal.'});
});

test('Node without FFI is explained', () => {
  const code = `import(${JSON.stringify(new URL('../src/screen.mjs', import.meta.url).href)}).then(m => m.openScreen()).catch(e => console.log(e.message))`;
  const env = {...process.env}; delete env.NODE_OPTIONS;
  assert.equal(execFileSync(process.execPath, ['--no-experimental-ffi', '-e', code], {encoding: 'utf8', env}).trim(), 'Run Node 26.4 or newer with --experimental-ffi.');
});

test('a command runs on the plain terminal and the screen comes back, also when it cannot start', async () => {
  const {renderer, renderOnce} = await createTestRenderer({width: 40, height: 10});
  try {
    await renderer.setupTerminal();
    const calls = [];
    for (const k of ['suspend', 'resume']) { const real = renderer[k].bind(renderer); renderer[k] = async () => { calls.push(k); await real(); }; }
    const node = (...args) => runOutside(renderer, process.execPath, args, {env: {...process.env, CODE: '3'}});
    assert.equal(await node('-e', 'process.exit(+process.env.CODE)'), 3);
    assert.equal(await runOutside(renderer, '/no/such/program', []), 127);
    assert.deepEqual(calls, ['suspend', 'resume', 'suspend', 'resume']);
    await renderOnce();
  } finally { renderer.destroy(); }
});

test('a command that runs too long for its caller is interrupted', async () => {
  const {renderer} = await createTestRenderer({width: 40, height: 10});
  try {
    await renderer.setupTerminal();
    const abort = new AbortController(), run = signal => runOutside(renderer, process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], {signal});
    setTimeout(() => abort.abort(), 300);
    const start = Date.now();
    assert.notEqual(await run(abort.signal), 0);
    assert.equal(await run(abort.signal), 130);
    assert.ok(Date.now() - start < 5000);
  } finally { renderer.destroy(); }
});
