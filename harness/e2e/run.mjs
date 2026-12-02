// Runs a TypeScript command through Vite (installed with Astro and Vitest); this Node build cannot strip types itself.
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { runnerImport } from 'vite';

const commands = { session: 'session-cli.ts', cleanup: 'cleanup-cli.ts' };
const [name, ...rest] = process.argv.slice(2);
if (!Object.hasOwn(commands, name)) throw new Error('Unknown command.');
process.argv.splice(2, process.argv.length, ...rest);
await runnerImport(fileURLToPath(new URL(commands[name], import.meta.url)), { configFile: false, logLevel: 'error' });
