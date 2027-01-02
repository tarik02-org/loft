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
/**
 * `loft archive`, as far as Loft goes: what becomes of it where `tar` fails is tested with the program itself. With
 * `SAYS_pack` or `SAYS_unpack` in its environment it only says that, in hex digits, once it is told something.
 */
const ARCHIVE = `(() => {
const { spawn } = require("node:child_process");
const [, , , what, folder] = process.argv;
process.stdin.on("end", () => process.exit());
const says = process.env["SAYS_" + what];
if (says) {
  if (what === "unpack") process.stdout.write(Buffer.from(says, "hex"));
  else process.stdin.once("data", () => process.stdout.write(Buffer.from(says, "hex")));
  process.stdin.resume();
  return;
}
const PART = 8 * 1024 * 1024, [MORE, PACKED, END, FAILED] = [0, 1, 2, 3];
const send = (kind, bytes = Buffer.alloc(0)) => {
  const head = Buffer.alloc(5);
  head[0] = kind;
  head.writeUInt32BE(bytes.length, 1);
  process.stdout.write(Buffer.concat([head, bytes]));
};
const isPacking = what === "pack";
const tar = isPacking ? spawn("tar", ["-czf", "-", "-C", folder, "."]) : spawn("sh", ["-c", 'mkdir -p -- "$1" && exec tar -xzpf - -C "$1"', "sh", folder]);
let said = "", packed = Buffer.alloc(0), isDone = false, asked = 0;
const answer = () => {
  while (asked > 0 && (packed.length >= PART || isDone)) {
    asked -= 1;
    if (packed.length === 0) return send(END);
    send(PACKED, packed.subarray(0, PART));
    packed = packed.subarray(PART);
  }
};
tar.stderr.on("data", (text) => (said += text));
tar.stdin.on("error", () => {});
tar.stdout.on("data", (bytes) => {
  packed = Buffer.concat([packed, bytes]);
  answer();
});
tar.on("close", (code) => {
  isDone = true;
  if (code !== 0) return send(FAILED, Buffer.from(said));
  return isPacking ? answer() : send(END);
});
let came = Buffer.alloc(0);
process.stdin.on("data", (bytes) => {
  came = Buffer.concat([came, bytes]);
  while (came.length >= 5 && came.length >= 5 + came.readUInt32BE(1)) {
    const [kind, end] = [came[0], 5 + came.readUInt32BE(1)];
    if (kind === MORE) {
      asked += 1;
      answer();
    } else if (kind === PACKED) {
      tar.stdin.write(came.subarray(5, end), () => send(MORE));
    } else {
      tar.stdin.end();
    }
    came = came.subarray(end);
  }
});
if (!isPacking) send(MORE);
})();`;
const STAND_IN = `#!/bin/sh
case "$3" in
  --check) case "$0" in *"$4"*) exit 0 ;; *) exit 1 ;; esac ;;
esac
[ "$1" = archive ] && exec '${process.execPath}' -e "$(cat <<'END'
${ARCHIVE}
END
)" "$0" "$@"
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
