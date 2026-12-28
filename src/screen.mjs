// Opens the terminal screen. @opentui/core is loaded here and not imported at the top: on Alpine it picks its native
// library by OPENTUI_LIBC, which must be set before the first import. Import modules that use it after openScreen().
import { spawn } from 'node:child_process';

/** The C library of this Linux, null on other systems. */
export function libc() {
  if (process.platform !== 'linux') return null;
  process.report.excludeNetwork = true;
  return process.report.getReport().header.glibcVersionRuntime ? 'glibc' : 'musl';
}

/**
 * Runs a command on the plain terminal while the screen is away. Returns its exit code, 127 when it cannot start.
 * `signal` interrupts it as Ctrl+C does.
 * Text for the plain terminal must come from such a command: the screen takes over what this process prints.
 */
export async function runOutside(renderer, command, args = [], {env = process.env, signal} = {}) {
  if (signal?.aborted) return 130;
  await renderer.suspend();
  let stop;
  try {
    return await new Promise(resolve => {
      const child = spawn(command, args, {stdio: 'inherit', env});
      signal?.addEventListener('abort', stop = () => child.kill('SIGINT'), {once: true});
      if (signal?.aborted) stop();
      child.on('error', () => resolve(127));
      child.on('close', code => resolve(code ?? 1));
    });
  } finally { signal?.removeEventListener('abort', stop); await renderer.resume(); }
}

/**
 * @typedef {object} Screen
 * @property {import('@opentui/core').CliRenderer} renderer
 * @property {Promise<void>} closed settles when the terminal is restored
 * @property {() => void} close
 * @property {(command: string, args?: string[], options?: {env?: NodeJS.ProcessEnv, signal?: AbortSignal}) => Promise<number>} runOutside
 */

/** Ctrl+C is a key here, for the application to handle. @returns {Promise<Screen>} */
export async function openScreen({input = process.stdin, output = process.stdout} = {}) {
  try { await import('node:ffi'); } catch { throw new Error('Run Node 26.4 or newer with --experimental-ffi.'); }
  if (!input.isTTY || !output.isTTY) throw new Error('Run it in a terminal.');
  if (libc()) process.env.OPENTUI_LIBC ??= libc();
  const { createCliRenderer } = await import('@opentui/core');
  const renderer = await createCliRenderer({stdin: input, stdout: output, useMouse: true, exitOnCtrlC: false, exitSignals: ['SIGTERM', 'SIGHUP', 'SIGQUIT']});
  // On the plain terminal Ctrl+C is a signal to the whole group, and it is meant for the command there.
  let outside = false;
  const interrupt = () => { if (!outside) renderer.destroy(); };
  process.on('SIGINT', interrupt);
  const closed = renderer.closed.finally(() => process.off('SIGINT', interrupt));
  return {
    renderer, closed,
    close: () => renderer.destroy(),
    runOutside: async (...args) => { outside = true; try { return await runOutside(renderer, ...args); } finally { outside = false; } },
  };
}
