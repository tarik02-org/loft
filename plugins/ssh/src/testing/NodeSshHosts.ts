import { connect } from "node:net";
import type { AddressInfo } from "node:net";

import * as Effect from "effect/Effect";
import ssh2 from "ssh2";
import type { AuthContext, Connection, Server } from "ssh2";

/** What it wants to be shown. */
export type Wants =
  | { readonly _tag: "Password"; readonly password: string }
  /** As one with PAM asks, which may ask for more than a password. */
  | { readonly _tag: "Answers"; readonly answers: ReadonlyArray<readonly [prompt: string, answer: string]> }
  /** Any key: whether a signature is good is looked at. */
  | { readonly _tag: "Key"; readonly publicKey: string };

const partsOf = (key: string) => key.split(" ").slice(0, 2).join(" ");

const letIn = (wants: Wants, said: AuthContext) => {
  if (wants._tag === "Password") {
    return said.method === "password" && said.password === wants.password ? said.accept() : said.reject(["password"]);
  }
  if (wants._tag === "Key") {
    const known = ssh2.utils.parseKey(wants.publicKey);
    const isKnown =
      said.method === "publickey" &&
      !(known instanceof Error) &&
      !Array.isArray(known) &&
      known.getPublicSSH().equals(said.key.data) &&
      (said.signature === undefined ||
        said.blob === undefined ||
        known.verify(said.blob, said.signature, said.hashAlgo));
    return isKnown ? said.accept() : said.reject(["publickey"]);
  }
  if (said.method !== "keyboard-interactive") {
    return said.reject(["keyboard-interactive"]);
  }
  const ask = (left: typeof wants.answers): void => {
    const [first, ...others] = left;
    if (first === undefined) {
      said.accept();
      return;
    }
    said.prompt([{ prompt: first[0], echo: false }], ([answer]) => {
      if (answer === first[1]) {
        ask(others);
      } else {
        said.reject(["keyboard-interactive"]);
      }
    });
  };
  return ask(wants.answers);
};

/** A shell that counts what it was told, so that nobody takes another one for it. `exit` ends it with 7. */
const serve = (client: Connection, name: string) => {
  client.on("tcpip", (accept, reject, { destIP, destPort }) => {
    const on = connect(destPort, destIP, () => {
      const stream = accept();
      stream.on("error", () => on.destroy());
      stream.pipe(on);
      on.pipe(stream);
    });
    on.on("error", reject);
  });
  client.on("session", (accept) => {
    const session = accept();
    session.on("pty", (allow) => allow());
    session.on("shell", (allow) => {
      const shell = allow();
      let count = 0;
      let line = "";
      shell.write(`Welcome to ${name}\r\n`);
      shell.on("data", (typed: Buffer) => {
        line += typed.toString("utf8");
        for (let end = line.indexOf("\r"); end !== -1; end = line.indexOf("\r")) {
          const said = line.slice(0, end);
          line = line.slice(end + 1);
          if (said === "exit") {
            shell.exit(7);
            shell.end();
            return;
          }
          shell.write(`${(count += 1)} ${said}\r\n`);
        }
      });
    });
  });
};

const newKey = () => ssh2.utils.generateKeyPairSync("ed25519");

/** An SSH server on this computer, until the scope closes. Others are reached through it as well. */
export const sshHost = Effect.fnUntraced(function* (name: string, wants: Wants) {
  const clients = new Set<Connection>();
  const seen = { signedIn: 0 };
  let key = newKey();
  const listen = (port: number) =>
    Effect.callback<Server>((resume) => {
      const server = new ssh2.Server({ hostKeys: [key.private] }, (client) => {
        clients.add(client);
        client.on("error", () => client.end());
        client.on("close", () => clients.delete(client));
        client.on("authentication", (said) => letIn(wants, said));
        client.on("ready", () => {
          seen.signedIn += 1;
          serve(client, name);
        });
      });
      server.listen(port, "127.0.0.1", () => {
        resume(Effect.succeed(server));
      });
    });
  const close = (server: Server) =>
    Effect.callback<void>((resume) => {
      server.close(() => {
        resume(Effect.void);
      });
      for (const client of clients) {
        client.end();
      }
    });
  let server = yield* listen(0);
  // SAFETY: it listens on a port, and not on a socket in a folder.
  const { port } = server.address() as AddressInfo;
  yield* Effect.addFinalizer(() => Effect.suspend(() => close(server)));
  return {
    name,
    address: "127.0.0.1",
    port,
    /** How often somebody was let in. */
    seen,
    /** As a file of known hosts has it. */
    key: () => partsOf(key.public),
    /** As after it was set up anew: with another key, and nobody signed in. */
    setUpAnew: Effect.gen(function* () {
      yield* close(server);
      key = newKey();
      server = yield* listen(port);
    }),
  };
});
export type SshHost = Effect.Success<ReturnType<typeof sshHost>>;
