// The local development configuration, except that no .env file is read: the tests use only their made-up values.
import { fileURLToPath, URL } from 'node:url';
import local from '../../astro.config.local.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
export default { ...local, root, vite: { ...local.vite, envDir: fileURLToPath(new URL('./no-env-files/', import.meta.url)), cacheDir: `${root}node_modules/.vite-auth-tests` } };
