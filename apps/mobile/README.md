# SmartQueue mobile

Run `npm ci` and `npm start` from this directory with Node 24. On PowerShell, use `npm.cmd` if script execution is restricted.

Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`. The build exports Android and iOS Hermes bundles and a web bundle. Use `npm run build -- --max-workers 2` to limit Metro workers on a development host. Test on a compatible Android emulator or device and an iOS simulator or device for native verification.

The five tabs and token details use synthetic fixtures. No credentials or provider services are needed to run the shell.
