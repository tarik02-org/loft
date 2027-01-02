# Build and publish

A plugin is one file, such as `launches-1.0.0.loft`. A person adds it in **Settings → Plugins → Add**, from a file, an address or a repository on GitHub.

## Build

In a checkout of Loft:

```sh
node packages/plugin-build/src/main.ts build path/to/launches
```

This takes from your folder

- `src/server/plugin.ts` and, if there is one, `src/web/plugin.tsx`,
- the version in `package.json`,
- what is new, from `CHANGELOG.md`.

The file is in `dist`. `--as 1.1.0-nightly.3` gives it another version.

The build fails if you import something that isn't [for plugins](how-it-works.md#what-you-may-import), or a package whose license isn't known to allow passing it on. The licenses of all packages built in go into the file.

**With a Vite configuration of your own**, add the plugin yourself. `vite build --watch` works then, too:

```ts
import { loft } from "@loft/plugin-build/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [loft()] });
```

**With another bundler**, produce `dist/server.mjs` and `dist/web/`, and let `pack` make the file:

```sh
node packages/plugin-build/src/main.ts pack path/to/launches
```

`pack` checks all imports. `packages/plugin-build/src/shared.ts` says what Loft shares, and `packPlugin.ts` beside it how the files must be named.

## The number of the contract

Each file says for which version of the contract it was built: `CONTRACT_VERSION` in `packages/plugin/src/contract.ts`.

**It is 0 until the first release of Loft.** The contract can then change with every build of Loft. So build your plugin against the version of Loft you use. Loft can't tell whether one with the number 0 fits, and it may break.

From 1 on, the number goes up when something in the contract is removed or changed. That only comes with a new [minor version](../server/compatibility.md) of Loft, never with a patch. A plugin runs only on a Loft with the same number, and any other says why it doesn't start.

## Sign it

A signature tells people that the next version is from you, too.

```sh
node packages/plugin-build/src/main.ts sign launches-1.0.0.loft --key ~/.ssh/launches
```

The key must be an SSH key of the type Ed25519. The first time somebody adds one of your plugins, they see its fingerprint and decide whether to trust you. Put the fingerprint somewhere they can compare it.

Unsigned plugins work, too, after a warning.

## Release it

Attach the file to a release on GitHub, named `<id>-<version>.loft`. People enter the repository once, and Loft finds the newest release by itself. It ignores drafts and pre-releases, except nightlies with tags like `v0.1.0-nightly.20261231.226bfe8`: nightlies of Loft prefer the newest one, and others take it if there is no release.

An address that always has the newest file works as well.

Loft looks for new versions every six hours. [Automatic updates](../server/updates.md#wait-before-automatic-updates) use the publication date on GitHub. A `plugin.json` can also give `release.publishedAt` (an ISO timestamp) and `release.security` (`true` for a security fix). The person sees your `CHANGELOG.md` or the text of the release, and updates. If they chose **Update automatically**, Loft installs a new version by itself if it is signed with a key they trust, the same as before. It waits until no agent works with the plugin, so nothing is cut off. If that never happens, the next start of Loft takes the new version. Unsigned ones never update by themselves. A new major version always waits for the person, so raise it if you change or delete what the plugin has stored.

If a version doesn't start, the one before runs again. Its tables stay as the newer one left them.

## Replace a plugin of Loft

A file with the ID of a plugin that comes with Loft takes its place. When Loft brings a newer version of its own, that one returns, unless the person chose **Keep this version when Loft updates**.

## Come along with Loft

Files in the folder `LOFT_PLUGINS_DIR` appear in **Settings → Plugins** and are off. Nothing of them runs until the person turns them on. The image brings Claude Agent this way.

Name the place of your releases in `package.json`, so that newer versions are found:

```json
{ "loft": { "releases": "mira/loft-launches" } }
```

## Keep the page fast

The first file of the web half is loaded with every page, by everybody. Keep it small:

- Load pages and tabs with `later(…)` of `@loft/ui/later`, and dialogs with `dialogLater(…)` of `@loft/ui/dialogs`.
- Don't put anything secret into the web half. Whoever reaches the server can read it, without signing in.
