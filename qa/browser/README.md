# Web browser smoke tests

Build the web app with `npm ci` and `npm run build` in `apps/web`. Then run
`npm ci` and `npm test` in `qa/browser`. The suite starts the production build
on `127.0.0.1:3198` and shuts down its test server when it finishes.

CI runs `npm run install:chromium` in the browser package to install Playwright
Chromium and the Linux runner dependencies. For an existing Chrome or Edge
installation, set `SMARTQUEUE_BROWSER_CHANNEL` to `chrome` or `msedge` before
running the tests. Set `SMARTQUEUE_WEB_DIRECTORY` to an absolute path if the
production web build is in a separate worktree.

The suite exercises the synthetic queue shell, including keyboard focus,
search, unauthorized mock feedback, reduced motion and theme switching on a
narrow viewport.
