import ssh2 from "ssh2";
import type { ParsedKey } from "ssh2";
import { expect, it } from "vite-plus/test";

import { bind, signingOf } from "./signing.ts";
import type { Bound } from "./signing.ts";

// What an honest OpenSSH sends is in `keysByHost.test.ts`. Here are those who are not.

const field = (bytes: Buffer | string) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(Buffer.byteLength(bytes));
  return Buffer.concat([length, Buffer.from(bytes)]);
};
const keyPair = () => {
  const key = ssh2.utils.parseKey(ssh2.utils.generateKeyPairSync("ed25519").private);
  if (key instanceof Error) {
    throw key;
  }
  return key;
};
const signedBy = (key: ParsedKey, data: Buffer) => {
  const signature = key.sign(data);
  if (signature instanceof Error) {
    throw signature;
  }
  return Buffer.concat([field(key.type), field(signature)]);
};
const [host, other, mine] = [keyPair(), keyPair(), keyPair()];
const [SESSION, ANOTHER] = [Buffer.alloc(32, 1), Buffer.alloc(32, 2)];

const binding = (key: ParsedKey, session: Buffer, by = key, isForwarding = false) =>
  Buffer.concat([
    field(key.getPublicSSH()),
    field(session),
    field(signedBy(by, session)),
    Buffer.from([isForwarding ? 1 : 0]),
  ]);
const signIn = (
  session: Buffer,
  more: { readonly user?: string; readonly key?: ParsedKey; readonly rest?: Buffer } = {},
) =>
  Buffer.concat([
    field(session),
    Buffer.from([50]),
    field(more.user ?? "git"),
    field("ssh-connection"),
    field("publickey"),
    Buffer.from([1]),
    field(mine.type),
    field((more.key ?? mine).getPublicSSH()),
    more.rest ?? Buffer.alloc(0),
  ]);
const read = (data: Buffer, bound: ReadonlyArray<Bound> = []) => signingOf(data, mine.getPublicSSH(), bound);

it("believes a host only with its own signature over the session", () => {
  const bound = bind([], binding(host, SESSION));
  expect(bound).toHaveLength(1);
  expect(read(signIn(SESSION), bound)).toMatchObject({ _tag: "SignIn", user: "git", hostKey: host.getPublicSSH() });
  // Somebody who has the public key of a host, as everybody does.
  expect(bind([], binding(host, SESSION, other))).toBeUndefined();
  expect(bind([], Buffer.concat([binding(host, SESSION), Buffer.from([0])]))).toBeUndefined();
});

it("signs in only to the host that the connection is for", () => {
  const bound = bind([], binding(host, SESSION)) ?? [];
  expect(read(signIn(ANOTHER), bound)).toBeUndefined();
  // The first one stays: nobody is let in under the name of another host after that.
  expect(bind(bound, binding(other, ANOTHER))).toBeUndefined();
});

it("tells through which hosts it is asked, and does not sign in at one that only passes it on", () => {
  const through = bind([], binding(host, SESSION, host, true)) ?? [];
  expect(read(signIn(SESSION), through)).toBeUndefined();
  const at = bind(through, binding(other, ANOTHER)) ?? [];
  expect(read(signIn(ANOTHER), at)).toMatchObject({ hostKey: other.getPublicSSH(), via: [host.getPublicSSH()] });
});

it("says that the host is not told, where a program tells none", () => {
  expect(read(signIn(SESSION))).toMatchObject({ _tag: "SignIn", hostKey: undefined });
});

it("signs nothing else, and nothing that it cannot read to the end", () => {
  expect(read(Buffer.from("a text that somebody wants to have signed"))).toBeUndefined();
  expect(read(signIn(SESSION, { rest: field("more") }))).toBeUndefined();
  expect(read(signIn(SESSION, { key: other }))).toBeUndefined();
  // A name that would look like something else in a rule.
  expect(read(signIn(SESSION, { user: "git@github.com via x" }))).toBeUndefined();
  // Written so that people read it the other way around.
  expect(read(signIn(SESSION, { user: "git\u202Emoc.buhtig" }))).toBeUndefined();
  const signature = (namespace: string, digest = Buffer.alloc(64)) =>
    Buffer.concat([Buffer.from("SSHSIG"), field(namespace), field(""), field("sha512"), field(digest)]);
  expect(read(signature("git"))).toEqual({ _tag: "Signature", namespace: "git", via: [] });
  expect(read(signature(""))).toBeUndefined();
  expect(read(signature("git", Buffer.alloc(3)))).toBeUndefined();
});
