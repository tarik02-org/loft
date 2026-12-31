import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { PROGRAMS } from "../../../src/environments/ProgramFiles.ts";

/**
 * `loft ssh serve` as far as sockets go. With a file `made-up` in its home it asks for what nobody has offered it, and
 * writes there what came of that; with a file `broken` it only says that it is.
 */
const SERVE = `
const fs = require("node:fs"), net = require("node:net"), { Duplex } = require("node:stream");
const ssh2 = require("${import.meta.resolve("ssh2").replace("file://", "")}");
const note = process.env.HOME + "/made-up";
const server = new ssh2.Server({ hostKeys: [ssh2.utils.generateKeyPairSync("ed25519").private] }, (client) => {
  const open = (path, then) => client.openssh_forwardOutStreamLocal(path, then);
  const makeUp = (path) => {
    const said = [];
    const paths = [path + "-of-another", "__proto__", ...Array(40).fill(path)];
    for (const one of paths) {
      open(one, (error) => {
        said.push([one === path, error === undefined]);
        if (said.length === paths.length) fs.writeFileSync(note, JSON.stringify(said));
      });
    }
  };
  client.on("authentication", (asked) => asked.accept());
  client.on("request", (accept, _reject, _name, { socketPath }) => {
    const listening = net.createServer({ allowHalfOpen: true }, (from) => {
      open(socketPath, (error, channel) => (error ? from.destroy() : from.pipe(channel).pipe(from)));
    });
    listening.listen(socketPath, () => {
      fs.chmodSync(socketPath, 0o600);
      accept();
      if (fs.existsSync(note)) makeUp(socketPath);
    });
  });
  client.on("close", () => process.exit());
});
process.stdin.on("end", () => process.exit());
server.injectSocket(Duplex.from({ readable: process.stdin, writable: process.stdout }));
`;
const STAND_IN = `#!/bin/sh
case "$3" in
  --check) case "$0" in *"$4"*) exit 0 ;; *) exit 1 ;; esac ;;
esac
[ -e "$HOME/broken" ] && echo "it is broken" >&2 && exit 1
exec '${process.execPath}' -e "$(cat <<'END'
${SERVE}
END
)" "$0" "$@"
`;

/** The one that was built, by its path in `LOFT_TEST_PROGRAM`: CI has it asked by what Loft asks with. */
const built = Config.String("LOFT_TEST_PROGRAM").pipe(Config.withDefault(undefined));

/** A folder for `LOFT_LINK_DIR` that has the program for each system: the one that was built, or else a stand-in. */
export const makePrograms = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  const program = yield* built;
  for (const name of Object.values(PROGRAMS.loft.files)) {
    yield* program === undefined
      ? fs.writeFileString(`${folder}/${name}`, STAND_IN)
      : fs.symlink(program, `${folder}/${name}`);
  }
  return { folder, isStandIn: program === undefined };
});
