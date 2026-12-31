import ssh2 from "ssh2";

// What is given to an SSH agent to sign, and who proves to be the host: PROTOCOL.agent, PROTOCOL.sshsig and RFC 4252,
// each as strictly as OpenSSH's own agent reads it. What cannot be read in full is nothing that is signed.

/** What is to be signed, as far as it says itself. */
export type Signing =
  | {
      readonly _tag: "SignIn";
      readonly user: string;
      /** The host's key. It was proven to be of this session; without one, the program did not say. */
      readonly hostKey: Buffer | undefined;
      readonly via: ReadonlyArray<Buffer>;
    }
  | { readonly _tag: "Signature"; readonly namespace: string; readonly via: ReadonlyArray<Buffer> };

/** A session of SSH that a connection to the agent is for. */
export interface Bound {
  readonly sessionId: Buffer;
  readonly hostKey: Buffer;
  /** Whether the agent is only passed on through that host. */
  readonly isForwarding: boolean;
}

const USERAUTH_REQUEST = 50;
const SIGNATURE_MARK = Buffer.from("SSHSIG");
/** More hosts one behind the other than anybody has. OpenSSH stops there too. */
const MOST_BOUND = 16;
/** Without what would let one name look like another, in a rule or for a person, and no longer than people read. */
const NAME = /^[^\s:*/\p{C}]{1,100}$/u;

/** Reads what is written one after another. Whatever is missing makes all of it wrong. */
function makeReader(bytes: Buffer) {
  let position = 0;
  let isWrong = false;
  const take = (length: number): Buffer => {
    if (position + length > bytes.length) {
      isWrong = true;
      return Buffer.alloc(0);
    }
    position += length;
    return bytes.subarray(position - length, position);
  };
  const byte = () => take(1)[0];
  const field = () => {
    const length = take(4);
    return isWrong ? length : take(length.readUInt32BE(0));
  };
  return {
    byte,
    field,
    text: () => field().toString("utf8"),
    /** Whether all was there, and nothing more. */
    isWhole: () => !isWrong && position === bytes.length,
  };
}

const same = (one: Buffer | undefined, other: Buffer | undefined) =>
  one !== undefined && other !== undefined && one.equals(other);

/** One of the two numbers of an ECDSA signature. SSH writes each as DER has it. */
const integer = (bytes: Buffer) => Buffer.concat([Buffer.from([2, bytes.length]), bytes]);

const HASHES: Readonly<Record<string, string>> = { "rsa-sha2-256": "sha256", "rsa-sha2-512": "sha512" };

/** Whether whoever has a host's key has signed this. A certificate, or a kind that Loft does not know, proves nothing. */
function isSignedBy(hostKey: Buffer, signature: Buffer, data: Buffer): boolean {
  const type = makeReader(hostKey).text();
  const key = ssh2.utils.parseKey(`${type} ${hostKey.toString("base64")}`);
  const read = makeReader(signature);
  const [format, value] = [read.text(), read.field()];
  if (key instanceof Error || !read.isWhole() || !key.getPublicSSH().equals(hostKey)) {
    return false;
  }
  if (key.type === "ssh-rsa") {
    const hash = HASHES[format];
    return hash !== undefined && key.verify(data, value, hash);
  }
  if (format !== key.type) {
    return false;
  }
  if (!format.startsWith("ecdsa-")) {
    return key.verify(data, value);
  }
  const both = makeReader(value);
  const numbers = Buffer.concat([integer(both.field()), integer(both.field())]);
  // Two numbers of 66 bytes at most, so its length may take a second byte.
  const length = numbers.length > 0x7f ? [0x81, numbers.length] : [numbers.length];
  return both.isWhole() && key.verify(data, Buffer.concat([Buffer.from([0x30, ...length]), numbers]));
}

/** What a connection is for once a program has said so, by `session-bind@openssh.com`; nothing if that does not hold. */
export function bind(bound: ReadonlyArray<Bound>, contents: Buffer): ReadonlyArray<Bound> | undefined {
  const read = makeReader(contents);
  const [hostKey, sessionId, signature, forwarding] = [read.field(), read.field(), read.field(), read.byte()];
  if (!read.isWhole() || !isSignedBy(hostKey, signature, sessionId)) {
    return undefined;
  }
  // One that is for signing in itself is for nothing after that.
  if (bound.some(({ isForwarding }) => !isForwarding) || bound.length >= MOST_BOUND) {
    return bound.some((one) => same(one.sessionId, sessionId) && same(one.hostKey, hostKey)) ? bound : undefined;
  }
  if (bound.some((one) => same(one.sessionId, sessionId))) {
    return undefined;
  }
  return [...bound, { hostKey, sessionId, isForwarding: forwarding !== 0 }];
}

/** Of RFC 4252, with the host's key that OpenSSH adds. `wanted` is the public key that is to sign. */
function signInFrom(data: Buffer, wanted: Buffer, bound: ReadonlyArray<Bound>): Signing | undefined {
  const read = makeReader(data);
  const sessionId = read.field();
  const type = read.byte();
  const [user, service, method] = [read.text(), read.text(), read.text()];
  const isSigned = read.byte();
  read.field();
  const key = read.field();
  const isHostBound = method === "publickey-hostbound-v00@openssh.com";
  const hostKey = isHostBound ? read.field() : undefined;
  const fits =
    read.isWhole() &&
    type === USERAUTH_REQUEST &&
    service === "ssh-connection" &&
    (method === "publickey" || isHostBound) &&
    isSigned !== 0 &&
    same(key, wanted) &&
    NAME.test(user);
  if (!fits) {
    return undefined;
  }
  const last = bound.at(-1);
  if (last === undefined) {
    // What the program writes there itself proves nothing.
    return { _tag: "SignIn", user, hostKey: undefined, via: [] };
  }
  const isOfThis =
    !last.isForwarding && same(last.sessionId, sessionId) && (!isHostBound || same(last.hostKey, hostKey));
  return isOfThis
    ? { _tag: "SignIn", user, hostKey: last.hostKey, via: bound.slice(0, -1).map((one) => one.hostKey) }
    : undefined;
}

function signatureFrom(data: Buffer, bound: ReadonlyArray<Bound>): Signing | undefined {
  const read = makeReader(data.subarray(SIGNATURE_MARK.length));
  const namespace = read.text();
  // Reserved, and to be passed over.
  read.field();
  const [hash, digest] = [read.text(), read.field()];
  const isDigest = (hash === "sha256" && digest.length === 32) || (hash === "sha512" && digest.length === 64);
  return read.isWhole() && isDigest && NAME.test(namespace)
    ? { _tag: "Signature", namespace, via: bound.map((one) => one.hostKey) }
    : undefined;
}

/** What it is that is to be signed; nothing if it is none of what Loft signs. */
export const signingOf = (data: Buffer, wanted: Buffer, bound: ReadonlyArray<Bound>): Signing | undefined =>
  data.subarray(0, SIGNATURE_MARK.length).equals(SIGNATURE_MARK)
    ? signatureFrom(data, bound)
    : signInFrom(data, wanted, bound);
