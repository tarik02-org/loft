import * as Effect from "effect/Effect";

import { SshRpcs } from "../SshRpcs.ts";
import { HostFiles } from "./HostFiles.ts";
import { Hosts } from "./Hosts.ts";
import { Shells } from "./Shells.ts";
import { hostsIn } from "./sshConfig.ts";

/** What the app is answered. */
export const handlers = SshRpcs.toLayer(
  Effect.gen(function* () {
    const hosts = yield* Hosts;
    const shells = yield* Shells;
    const files = yield* HostFiles;
    return SshRpcs.of({
      hosts: () => hosts.list,
      saveHost: ({ newId, ...host }) => hosts.save(host, newId),
      addHosts: (wanted) => hosts.add(wanted.hosts),
      readConfig: ({ text }) => hostsIn(text),
      removeHost: ({ id }) => shells.closeWith(id, hosts.remove(id)),
      untrusted: ({ id, isAnew }) => hosts.untrusted(id, isAnew),
      trust: ({ id, key }) => hosts.trust(id, key),
      shells: () => shells.list,
      openShell: shells.open,
      home: ({ id }) => files.home(id),
      folder: ({ id, path }) => files.folder(id, path),
      file: ({ id, path }) => files.read(id, path),
      saveText: ({ id, path, ...text }) => files.save(id, path, text),
      makeFolder: ({ id, path }) => files.makeFolder(id, path),
      rename: ({ id, path, to }) => files.rename(id, path, to),
      removeFile: ({ id, path }) => files.remove(id, path),
      closeShell: ({ tab }) => shells.close(tab),
    });
  }),
);
