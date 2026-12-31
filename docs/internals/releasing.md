# Releasing

What is published, how a version comes about, and how it is signed.

## What is published

| Tag of the image                                 | Made by                                                                       | Workflow       |
| ------------------------------------------------ | ----------------------------------------------------------------------------- | -------------- |
| `:nightly`, `:<version>-nightly.<date>.<commit>` | each push to `master` whose tests pass, unless it changed only docs or crates | `nightly.yml`  |
| `:<version>`, `:<major>.<minor>`, `:latest`      | merging `chore: release <version>`                                            | `release.yml`  |
| `:pr-<number>`                                   | a pull request with the label `build-artifacts`                               | `preview.yml`  |
| `:deployed`                                      | a person, for the nightly that is rolled out                                  | `deployed.yml` |

A release on GitHub also has the single files for Linux, macOS and Windows, the bundle, the desktop app, the documentation (`loft-docs.tar.gz`) and `SHA256SUMS`. In a nightly, that covers all but the bundle and Claude Agent: `bundle.json` has the checksum of the bundle. Nightlies replace each other. Give one that is in use the tag `deployed`, or it is deleted later:

```sh
gh workflow run deployed.yml -f version=<version>
```

While one push is published, later ones wait, and only the newest is taken. So not every commit has a nightly. A run that finds a newer push waiting as it begins leaves all to that one. A change of only docs comes with the next one, as every Loft [has them in it](web-app.md#the-documentation).

### How a nightly comes about

1. `ci.yml` looks what is left to do. What has passed for the very same files isn't tested again: each job that passed leaves an artifact named after the tree of Git, `passed-test-<tree>`. A squash of a branch that is in line with `master` has the tree of that branch. So **start `ci.yml` and `tests.yml` for the branch after you bring it in line, and merge once both pass**: then it is published in some minutes.
2. `server.yml` makes and tries the bundle and the image beside the tests. The image waits as `:candidate-<version>`.
3. Once all has passed, `nightly.yml` signs the bundle and puts it into the release, and the image gets its tags. From then on, a Loft can update itself.
4. `nightly-files.yml` makes the single files and the desktop app in a run of its own, and takes [the documentation](web-app.md#the-documentation) out of the bundle. The next push doesn't wait for it. Until it's done, the release has those of the nightly before. The description of the release says which version each part has.

A file of the release is uploaded as `<name>.new`, and then takes the place of the one before.

## Versions and changelogs

[Changesets](https://github.com/changesets/changesets) keeps them. Four things have a version: Loft (`@loft/server`), Claude Agent, the program `loft` (`@loft/cli`), and the desktop app. The program's version moves only when `crates/` changes.

**Until the first release**, `.changeset` has one description for each part. Edit it when your change makes it wrong or incomplete. Add no new file.

**After that**, `pnpm changeset` asks what people will notice, and writes a file for the pull request.

## Make a release

1. `release.yml` keeps the pull request `chore: release <version>` up to date.
2. Merge it. The workflow tags the commit, publishes everything, and writes the changelog into the release.

If a job fails after the tag exists, run it again. A release is a draft until all its files are there. If it failed halfway, delete the draft first.

Claude Agent has releases of its own, `claude-agent-v<version>`, since the SDK moves at another pace.

**To turn releases on:** allow GitHub Actions to create pull requests, make the label `build-artifacts`, run `gh variable set PUBLISH --body true`, and `gh workflow enable preview.yml`. For others to pull the image, make the package public.

## The bundle

`pnpm bundle` puts everything into `packages/server/dist/loft`. It needs only Node.js, and is the same for all systems. The image is this folder.

| In it                                 |                                                                    |
| ------------------------------------- | ------------------------------------------------------------------ |
| `server`                              | all JavaScript, with a launcher, and Loft's plugins as files       |
| `server/shared`                       | the modules that plugins share with the server                     |
| `web`                                 | the app, and [the documentation](web-app.md#the-documentation)     |
| `plugins`                             | plugins that come along, turned off                                |
| `link`                                | the programs for computers and sandbox servers, if they were built |
| `bin`, `vendor`, `node_modules`       | what packages look for in a fixed place                            |
| `about.json`                          | version, commit and migrations                                     |
| `LICENSE`, `THIRD_PARTY_NOTICES.json` | Loft's terms, and those of everything in it                        |

`pnpm binaries` makes the single files from it, all on Linux: Node.js for the other system comes from nodejs.org. They unpack themselves at the first start, since threads and WebAssembly have to be files. The one for Macs is signed without a certificate, as Macs with Apple silicon start nothing without a signature.

**Settings → Licenses** shows the terms of everything in the bundle, and of plugins that were added. The bundle and the single files also have them as Markdown. Node.js, the programs in Rust and the desktop app are included, each with a list of its own. How a new one gets there: [Add a dependency](development.md#add-a-dependency).

## The launcher

`server/launcher.mjs` starts the server as a process of its own and holds the port. So one version can hand it to the next.

Another version is a bundle in `versions/<version>` of the data folder. The launcher starts it beside the old one, or after it with PGlite. Once it's well, the old one finishes its work and ends. If the new one isn't well within two minutes, or ends within ten, the last good version continues, and `failed.json` says why. `chosen.json` remembers the choice, until the image or file itself is another one. The folder of a version stays until its server has ended, which may be half an hour later: it still reads from there, such as QuickJS for each script.

A plugin's code is unpacked beside a link `node_modules` that leads to `server/shared`. So Node finds the shared modules by its own rules. In the app, an import map does the same.

## Builds of agents

In **developer mode**, an agent can replace the running Loft with a build of its own (`run_build`), or add a plugin (`add_plugin`). The person is asked on every level, as a server knows all secrets. Only a rule that names the tool changes that. Turning the mode on needs the password or a passkey. **Back** returns to the published version.

A build that only changes the app is shown without a restart, if it makes the same requests. If it stays blank, open `/back`.

At each start, such a build creates the tables of all migrations that ran once more, in a separate schema, and compares them. If they differ, because it changed an old migration, it doesn't start.

## Signatures

Everything that is released is signed with one Ed25519 key, in the format of `ssh-keygen -Y sign`. The public half is in `LOFT_KEYS` in `domain/src/Signed.ts`, and in `crates/cli/protocol/keys.json`.

| Signed             | Checked by                                                           |
| ------------------ | -------------------------------------------------------------------- |
| `bundle.json`      | Loft, before it installs a version                                   |
| files of plugins   | Loft                                                                 |
| the program `loft` | each computer                                                        |
| `SHA256SUMS`       | [whoever checks a download](../server/install.md#check-the-download) |

Signing comes once everything is built and tested: by `sign.yml` for a release, and by `nightly.yml` and `nightly-files.yml` for a nightly. Only the programs for computers are signed earlier, as their signatures go into the bundle. All of it runs at GitHub, not on our own runners, where other jobs could read the key. The key is in the environment `signing`, which only `master` can use, and in the owner's vault. A signature means that something came through CI. It doesn't mean that it is good.

A workflow that calls `sign.yml` needs `secrets: inherit`. Otherwise the key is silently empty.

### If the key is lost

Copy it from the vault to GitHub again, and check it:

```sh
pbpaste | gh secret set LOFT_SIGNING_KEY --env signing --repo tarik02-org/loft
gh workflow run sign.yml --repo tarik02-org/loft --ref master
```

If it isn't in the vault either, treat it as stolen.

### If the key is stolen

Whoever has it can sign a "newer version" of Loft.

1. Set **Settings → Updates** to **Off** in every Loft that runs.
2. Make a new key on a disk in memory, and give it to GitHub and the vault:

   ```sh
   disk=$(hdiutil attach -nomount ram://8192 | awk '{print $1}')
   diskutil erasevolume HFS+ LoftKey "$disk"
   ssh-keygen -q -t ed25519 -N "" -C loft -f /Volumes/LoftKey/loft
   gh secret set LOFT_SIGNING_KEY --env signing --repo tarik02-org/loft < /Volumes/LoftKey/loft
   pbcopy < /Volumes/LoftKey/loft    # into the vault, then copy something else
   cat /Volumes/LoftKey/loft.pub
   diskutil eject "$disk"
   ```

3. Replace the key in `LOFT_KEYS`, in `crates/cli/protocol/keys.json`, and in [Install](../server/install.md#check-the-download).
4. Update every Loft by hand once, with the image or file of the next nightly. The running ones know only the old key and refuse it.
5. Run `loft update` on every computer with Loft Link, for the same reason.

If the environment has to be made again:

```sh
gh api -X PUT repos/tarik02-org/loft/environments/signing --input - <<< '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}'
gh api -X POST repos/tarik02-org/loft/environments/signing/deployment-branch-policies -f name=master -f type=branch
```
