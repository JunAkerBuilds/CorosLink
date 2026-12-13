# npm compatibility shims

Build-tool dependencies (electron-builder, @electron/asar 3, electron-winstaller)
still pull in minimatch < 11, which has GHSA-g3hv-75wg-m249 and no patched
3.x/5.x/9.x/10.x release. `package.json` overrides send them here instead:

- `minimatch/` is every `minimatch` in the tree (`"minimatch": "$minimatch"`).
  Its named exports are minimatch 11 (root devDependency `minimatch-11`). It
  adds back the callable default export that @electron/asar 3 and dir-compare 4
  call, which keeps minimatch 3's Windows behaviour of reading `\` in patterns
  as a path separator. Named-export callers get minimatch 11 as is.
- `glob-callback/` is every glob 7 in the tree (`"glob@^7": "$glob"`), used by
  @electron/asar 3 and rimraf 2. glob 7 reads minimatch 3 internals and cannot
  run on minimatch 11. The adapter covers `glob(pattern, options, cb)`,
  `glob.sync` and `glob.hasMagic` on glob 14 (root devDependency `glob-14`),
  sorted and `/`-separated like glob 7. It has no `Glob`/`GlobSync` classes, so
  check `npm ls glob` when a new dependency brings in glob 7.

Because the root `glob` and `minimatch` are these shims, import `glob-14` or
`minimatch-11` in project code, not `glob` or `minimatch`.

Overrides that point at a `file:` package only resolve correctly when the
overridden name is a root dependency of the same name (`$minimatch`, `$glob`);
otherwise npm resolves the path relative to the dependent package.

Remove both shims, with their overrides and the `minimatch-11`/`glob-14`
aliases, once `npm ls minimatch` would show only minimatch 11 without them
(electron-builder on @electron/asar 4, and dir-compare, ejs and rimraf
updated).

## Version overrides

Three more overrides in `package.json` only lift versions; no shim:

- `"tar": "^8.0.2"`: app-builder-lib 26 asks for tar `^7.5.7`, and tar 7 has
  the advisories fixed in 8.0.0–8.0.2. app-builder-lib calls only `create` and
  `extract` with a `file`, which tar 8 keeps. tar 8 needs Node 22, which CI
  uses. Drop the override once `npm view app-builder-lib dependencies.tar`
  allows 8.
- `"node-gyp": "^13.2.0"`: goes with the tar override. node-gyp 12 extracts
  the Node and Electron headers by piping the download into `tar.extract()`
  with no `file`, a stream mode tar 8 removed ("extract needs input or file").
  That breaks `npm ci` on a machine without cached headers, since npm runs
  `node-gyp rebuild` for better-sqlite3 (CI, 2026-12-11). node-gyp 13.2 is the
  first to extract with tar 8's `input`. @electron/rebuild 4.2 still asks for
  `^12.2.0`; 13's only breaking change is Node `^22.22.2`. Drop the override
  with the tar one, or once `npm view @electron/rebuild dependencies.node-gyp`
  allows 13. To check a change here, run `npm ci` with
  `npm_config_devdir` pointing at an empty folder so the headers download.
- `"cross-spawn": "^7.1.2"`: keeps every copy on 7.1.x (GHSA-ghv9-86vm-4v8m,
  GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f). Its users already accept 7.1.
