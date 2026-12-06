# SmartQueue web

Run `npm ci` and `npm run dev` from this directory with Node 24. The local Next.js development server uses port 3000 by default. On PowerShell, use `npm.cmd` if script execution is restricted.

The staff shell renders the synthetic queue from `lib/mock-queue.ts`. The mock state selector exercises loading, empty, error, and unauthorized states locally. The shell has no live API or booking controls.

Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` before integration.
