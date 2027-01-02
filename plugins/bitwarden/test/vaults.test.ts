import { CredentialRef, StoreName } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import { WebSite } from "@loft/domain/Site";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import type { OpenedKey, OpenedLogin, OpenedSecret } from "@loft/plugin/server/PasswordPlaces";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import type { VaultId } from "../src/Vault.ts";
import { ACCOUNT, FOLDER, makeVaultHost, PASSWORD, wanted } from "./vaultHost.ts";

const FIGMA = CredentialRef.make("bitwarden/figma");
const REGISTRY = CredentialRef.make("bitwarden/registry");
const NAME = StoreName.make("bitwarden");
const [FIGMA_THERE, ...OTHERS] = ACCOUNT.items;
/** Of P-256, as far as anybody looks here. */
const KEY = `MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg${"A".repeat(44)}`;

/** A vault that is open, of whose folder Loft has the logins. */
const open = Effect.gen(function* () {
  const host = yield* makeVaultHost;
  const { id } = yield* host.vaults.add(wanted());
  const chosen = { id, part: FOLDER, mayWrite: false, zones: NO_ZONE };
  yield* host.vaults.change(chosen);
  yield* host.fit;
  return { ...host, id, chosen, place: yield* host.place(NAME) };
});
/** One that has to be a login. */
const login = <E>(opening: Effect.Effect<OpenedKey | OpenedLogin | OpenedSecret, E>) =>
  Effect.map(opening, (opened) => {
    if (opened._tag !== "Login") {
      throw new Error("This is no login");
    }
    return { ...opened, password: Redacted.value(opened.password) };
  });
const refsOf = ({ vaults }: Pick<Effect.Success<typeof open>, "vaults">, id: VaultId) =>
  Effect.map(vaults.credentials(id), (all) => all.map(({ ref }): string => ref));

it.live("sees nothing until a person has said what, and then only logins of that folder", () =>
  Effect.gen(function* () {
    const { vaults, store } = yield* makeVaultHost;
    const { id } = yield* vaults.add(wanted());
    expect(yield* vaults.credentials(id)).toEqual([]);
    yield* vaults.sync(id);
    expect(yield* vaults.credentials(id)).toEqual([]);
    expect(yield* vaults.parts(id)).toEqual([FOLDER]);
    yield* vaults.change({ id, part: FOLDER, mayWrite: false, zones: NO_ZONE });
    expect(yield* vaults.credentials(id)).toMatchObject([
      {
        ref: FIGMA,
        description: "Figma",
        username: "mira@harbour.example",
        hasCode: false,
        sites: [{ address: "figma.com" }, { address: "*.figma.com" }],
      },
      { ref: REGISTRY, hasCode: true, sites: [{ address: "registry.harbour.example:8443" }] },
    ]);
    // What is kept can be read by nobody who has only that.
    const kept = [...(yield* store.loginsOf(id)).map(({ known }) => known), (yield* store.sessionOf(id)) ?? []];
    const words = kept.map((one) => new TextDecoder().decode(Uint8Array.from(one))).join("\n");
    for (const text of ["Figma", ACCOUNT.password, "session of", "figma-pw"]) {
      expect(words).not.toContain(text);
    }
  }),
);

it.live("opens a login and its code, also after a restart, until it is locked", () =>
  Effect.gen(function* () {
    const { vaults, id, restart } = yield* open;
    const first = yield* login(vaults.open(id, REGISTRY));
    expect([first.username, first.password]).toEqual(["mira@harbour.example", "registry-pw"]);
    const { vaults: again } = yield* restart;
    expect((yield* login(again.open(id, REGISTRY))).password).toBe("registry-pw");
    const code = yield* Effect.flatMap(again.codeNow(id, REGISTRY), Effect.fromNullishOr);
    expect(Redacted.value(code)).toBe("482107");
    expect(yield* again.codeNow(id, FIGMA)).toBeUndefined();
    yield* again.lock(id);
    expect(yield* Effect.flip(again.open(id, REGISTRY))).toMatchObject({ isLocked: true });
    // It is found all the same, so that somebody can be asked to open it.
    expect(yield* refsOf({ vaults: again }, id)).toEqual([FIGMA, REGISTRY]);
  }),
);

it.live("is opened with the master password alone, for as long as was said, and has what is new there", () =>
  Effect.gen(function* () {
    const { vaults, id, place, saveThere } = yield* open;
    yield* vaults.lock(id);
    yield* saveThere({ items: FIGMA_THERE === undefined ? [] : [FIGMA_THERE] });
    expect(yield* Effect.flip(vaults.unlock(id, Redacted.make("no"), "day"))).toMatchObject({
      detail: "This isn't the master password",
    });
    const lock = yield* Effect.fromNullishOr(place.lock);
    expect(yield* lock.about).toMatchObject({ account: "mira@harbour.example (bitwarden)", usual: "hours" });
    expect((yield* Effect.flip(lock.open(PASSWORD, "forever"))).detail).toContain("for how long");
    yield* lock.open(PASSWORD, "day");
    expect((yield* lock.about).usual).toBe("day");
    expect(yield* refsOf({ vaults }, id)).toEqual([FIGMA]);
  }),
);

it.live("answers nothing more once another server has locked it, or its time is over", () =>
  Effect.gen(function* () {
    const { vaults, id, store } = yield* open;
    yield* vaults.open(id, FIGMA);
    yield* store.lock(id);
    expect(yield* Effect.flip(vaults.open(id, FIGMA))).toMatchObject({ isLocked: true });
    yield* vaults.unlock(id, PASSWORD, "always");
    expect(yield* vaults.open(id, FIGMA)).toMatchObject({ username: "mira@harbour.example" });
  }),
);

it.live("says in which folders and collections each login is, as these are called now", () =>
  Effect.gen(function* () {
    const { vaults, id, chosen, saveThere } = yield* open;
    const items = [...(FIGMA_THERE === undefined ? [] : [{ ...FIGMA_THERE, collectionIds: ["team"] }]), ...OTHERS];
    yield* saveThere({ items, collections: [{ id: "team", name: "Harbour team" }] });
    yield* vaults.sync(id);
    yield* vaults.change({ ...chosen, part: null });
    const folders = Effect.map(vaults.credentials(id), (all) => all.map((one) => [one.ref, one.folders]));
    expect(yield* folders).toEqual([
      ["bitwarden/bank", []],
      [FIGMA, ["Agents", "Harbour team"]],
      [REGISTRY, ["Agents"]],
    ]);
    yield* saveThere({ folders: [{ id: FOLDER.id, name: "Robots" }] });
    yield* vaults.sync(id);
    expect(yield* folders).toEqual([
      ["bitwarden/bank", []],
      [FIGMA, ["Robots"]],
      [REGISTRY, ["Robots"]],
    ]);
  }),
);

it.live("has the SSH keys of its folder too, whose private halves are only there while it is open", () =>
  Effect.gen(function* () {
    const { vaults, id, store, saveThere } = yield* open;
    const sshKey = {
      privateKey: "the-private-half",
      publicKey: "ssh-ed25519 AAAATIDES",
      keyFingerprint: "SHA256:tides",
    };
    const key = { id: "6", name: "Deploy to nimbus", folderId: FOLDER.id, type: 5, sshKey };
    const asksAgain = { ...key, id: "7", name: "Asks again", reprompt: 1 };
    yield* saveThere({ items: [...ACCOUNT.items, key, asksAgain] });
    yield* vaults.sync(id);
    const ref = CredentialRef.make("bitwarden/deploy-to-nimbus");
    expect(yield* refsOf({ vaults }, id)).toEqual([ref, FIGMA, REGISTRY]);
    const listed = Effect.map(vaults.credentials(id), (all) => all.find((one) => one.ref === ref));
    expect(yield* listed).toEqual({
      kind: "ssh",
      ref,
      id: key.id,
      description: "Deploy to nimbus",
      publicKey: sshKey.publicKey,
      folders: ["Agents"],
    });
    const opened = yield* vaults.open(id, ref);
    expect(opened._tag === "Ssh" && Redacted.value(opened.privateKey)).toBe(sshKey.privateKey);
    yield* vaults.lock(id);
    expect(yield* listed).toMatchObject({ publicKey: sshKey.publicKey });
    expect(yield* Effect.flip(vaults.open(id, ref))).toMatchObject({ isLocked: true });
    const kept = (yield* store.loginsOf(id)).map(({ known }) => new TextDecoder().decode(Uint8Array.from(known)));
    expect(kept.join("\n")).not.toContain("private-half");
  }),
);

const hidden = (name: string, value: string) => ({ name, value, type: 1 });

it.live("has notes and hidden fields as secrets, by the name of the entry and the field", () =>
  Effect.gen(function* () {
    const { vaults, id, store, saveThere } = yield* open;
    const more = { folderId: FOLDER.id, type: 2 };
    const codes = {
      ...more,
      id: "6",
      name: "Recovery codes",
      notes: "first code\nsecond code",
      fields: [hidden("PIN", "4711")],
    };
    const figma = {
      ...FIGMA_THERE,
      id: "1",
      name: "Figma",
      folderId: FOLDER.id,
      notes: "Mira's own",
      fields: [hidden("API key", "fig-123"), { name: "Plan", value: "team", type: 0 }, hidden("Empty", "")],
    };
    const asksAgain = { ...codes, id: "7", name: "Asks again", reprompt: 1 };
    yield* saveThere({ items: [figma, codes, asksAgain, { ...more, id: "8", name: "Nothing in it" }] });
    yield* vaults.sync(id);
    const seen = (yield* vaults.credentials(id)).map(({ ref, kind, description }) => [ref, kind, description]);
    expect(seen).toEqual([
      ["bitwarden/figma", "login", "Figma"],
      ["bitwarden/figma-api-key", "secret", "Figma: API key"],
      ["bitwarden/recovery-codes", "secret", "Recovery codes"],
      ["bitwarden/recovery-codes-pin", "secret", "Recovery codes: PIN"],
    ]);
    const secretOf = (name: string) =>
      Effect.map(vaults.open(id, CredentialRef.make(name)), (one) =>
        one._tag === "Secret" ? Redacted.value(one.value) : undefined,
      );
    expect(yield* secretOf("bitwarden/recovery-codes")).toBe("first code\nsecond code");
    expect(yield* secretOf("bitwarden/recovery-codes-pin")).toBe("4711");
    expect(yield* secretOf("bitwarden/figma-api-key")).toBe("fig-123");
    const kept = (yield* store.loginsOf(id)).map(({ known }) => new TextDecoder().decode(Uint8Array.from(known)));
    expect(kept.join("\n")).not.toMatch(/4711|fig-123|first code/);

    // A field that is emptied goes, and what is written anew is there at once.
    yield* saveThere({ items: [{ ...codes, notes: "three", fields: [hidden("PIN", "")] }] });
    yield* vaults.sync(id);
    expect(yield* refsOf({ vaults }, id)).toEqual(["bitwarden/recovery-codes"]);
    expect(yield* secretOf("bitwarden/recovery-codes")).toBe("three");
  }),
);

it.live("keeps the name of a login that is called otherwise there, and forgets one that is gone", () =>
  Effect.gen(function* () {
    const { vaults, id, saveThere } = yield* open;
    const renamed = FIGMA_THERE === undefined ? [] : [{ ...FIGMA_THERE, name: "Design" }];
    yield* saveThere({ items: [...renamed, ...OTHERS.filter((one) => one.id !== "2")] });
    yield* vaults.sync(id);
    const seen = (yield* vaults.credentials(id)).map(({ ref, description }) => [ref, description]);
    expect(seen).toEqual([[FIGMA, "Design"]]);
  }),
);

it.live("keeps a new login in its folder, by the name that the person was shown, with a port that it is for", () =>
  Effect.gen(function* () {
    const { vaults, id, place, itemThere } = yield* open;
    const ref = CredentialRef.make("bitwarden/harbour");
    const web = { _tag: "Web", address: WebSite.make("harbour.example") } as const;
    const below = { _tag: "Web", address: WebSite.make("*.harbour.example") } as const;
    const port = { _tag: "Port", environmentId: EnvironmentId.make("nimbus"), port: 5173 } as const;
    const writing = yield* Effect.fromNullishOr(place.writing);
    yield* writing.add({
      kind: "login",
      ref,
      title: "harbour.example",
      username: "mira",
      password: Redacted.make("made-pw"),
      sites: [web, below, port],
    });
    expect(yield* itemThere(({ name }) => name === "harbour.example")).toMatchObject({
      folderId: FOLDER.id,
      login: { username: "mira", password: "made-pw" },
    });
    yield* vaults.sync(id);
    const there = (yield* vaults.credentials(id)).find((one) => one.ref === ref);
    // Bitwarden knows nothing of ports.
    expect(there).toMatchObject({ sites: [web, below, port] });
  }),
);

it.live("keeps a new key as a key of Bitwarden, and a new secret as a note, by the names that they have in Loft", () =>
  Effect.gen(function* () {
    const { vaults, id, place, itemThere } = yield* open;
    const [key, token] = [CredentialRef.make("bitwarden/nimbus-key"), CredentialRef.make("bitwarden/nimbus-token")];
    const writing = yield* Effect.fromNullishOr(place.writing);
    const pair = { publicKey: "ssh-ed25519 AAAATIDES", privateKey: Redacted.make("the-private-half") };
    yield* writing.add({ kind: "ssh", ref: key, title: "Signs for nimbus", fingerprint: "SHA256:tides", ...pair });
    yield* writing.add({ kind: "secret", ref: token, title: "Of the hook", value: Redacted.make("made-token") });
    expect(yield* itemThere(({ name }) => name === "Signs for nimbus")).toMatchObject({
      type: 5,
      folderId: FOLDER.id,
      sshKey: { privateKey: "the-private-half", publicKey: pair.publicKey, keyFingerprint: "SHA256:tides" },
    });
    expect(yield* itemThere(({ name }) => name === "Of the hook")).toMatchObject({ type: 2, notes: "made-token" });
    const seen = Effect.map(vaults.credentials(id), (all) => all.map(({ ref, kind }) => [ref, kind]));
    const all = [
      [FIGMA, "login"],
      [key, "ssh"],
      [token, "secret"],
      [REGISTRY, "login"],
    ];
    expect(yield* seen).toEqual(all);
    yield* vaults.sync(id);
    expect(yield* seen).toEqual(all);
    const opened = yield* vaults.open(id, token);
    expect(opened._tag === "Secret" && Redacted.value(opened.value)).toBe("made-token");
  }),
);

it.live("changes a password there, and may write only where a person has said so", () =>
  Effect.gen(function* () {
    const { vaults, chosen, place, id, saveThere, itemThere } = yield* open;
    const [figma] = withPasskeys(THERE);
    const before = { ...(yield* Effect.fromNullishOr(figma?.login)), totp: "SEED" };
    yield* saveThere({ items: [{ id: "1", name: "Figma", folderId: FOLDER.id, type: 1, login: before }, ...OTHERS] });
    yield* vaults.sync(id);
    const writing = yield* Effect.fromNullishOr(place.writing);
    expect(yield* writing.isAllowed).toBe(false);
    yield* vaults.change({ ...chosen, mayWrite: true });
    expect(yield* writing.isAllowed).toBe(true);
    yield* writing.change(FIGMA, Redacted.make("fresh-pw"));
    // All else of it stays.
    expect(yield* itemThere((one) => one.id === "1")).toMatchObject({
      name: "Figma",
      login: { ...before, password: "fresh-pw" },
    });
  }),
);

const THERE = {
  credentialId: "00010203-0405-0607-0809-0a0b0c0d0e0f",
  keyType: "public-key",
  keyAlgorithm: "ECDSA",
  keyCurve: "P-256",
  keyValue: KEY,
  rpId: "figma.com",
  rpName: "Figma",
  userHandle: "bWlyYQ",
  userName: "mira",
  userDisplayName: "Mira",
  counter: "3",
  discoverable: "true",
  creationDate: "2026-01-01T00:00:00.000Z",
};
const withPasskeys = (...fido2Credentials: ReadonlyArray<Readonly<Record<string, string>> | string>) =>
  FIGMA_THERE?.login === undefined ? [] : [{ ...FIGMA_THERE, login: { ...FIGMA_THERE.login, fido2Credentials } }];

it.live("has passkeys as Bitwarden has them, and keeps those that a site makes beside them", () =>
  Effect.gen(function* () {
    const { vaults, id, saveThere, itemThere } = yield* open;
    yield* saveThere({ items: [...withPasskeys(THERE), ...OTHERS] });
    yield* vaults.sync(id);
    const first = yield* Effect.flatMap(login(vaults.open(id, FIGMA)), ({ passkey }) => Effect.fromNullishOr(passkey));
    expect(first).toMatchObject({ credentialId: "AAECAwQFBgcICQoLDA0ODw", rpId: "figma.com", counter: 3 });
    yield* vaults.keepPasskey(id, FIGMA, { ...first, counter: 4 });
    const later = { ...first, credentialId: "dGlkZQ", counter: 0, createdAt: first.createdAt + 1000 };
    yield* vaults.keepPasskey(id, FIGMA, later);
    const odd = { ...later, privateKey: Redacted.make("AAAA") };
    expect((yield* Effect.flip(vaults.keepPasskey(id, FIGMA, odd))).detail).toContain("cannot keep");
    expect((yield* itemThere((one) => one.id === "1"))?.login).toMatchObject({
      password: "figma-pw",
      fido2Credentials: [
        { ...THERE, counter: "4" },
        { credentialId: "b64.dGlkZQ", rpId: "figma.com", counter: "0", keyValue: KEY },
      ],
    });
    expect((yield* login(vaults.open(id, FIGMA))).passkey).toEqual(later);
    expect((yield* vaults.credentials(id)).find((one) => one.ref === FIGMA)).toMatchObject({
      passkeyAt: later.createdAt,
    });
  }),
);

it.live("adds no passkey beside those that it cannot read, and lists the login all the same", () =>
  Effect.gen(function* () {
    const { vaults, id, saveThere, itemThere } = yield* open;
    yield* saveThere({ items: [...withPasskeys("of-later"), ...OTHERS] });
    yield* vaults.sync(id);
    expect(yield* refsOf({ vaults }, id)).toEqual([FIGMA, REGISTRY]);
    const passkey = {
      credentialId: "dGlkZQ",
      rpId: "figma.com",
      userHandle: "bWlyYQ",
      userName: "mira",
      privateKey: Redacted.make(KEY),
      counter: 0,
      createdAt: 0,
    };
    expect((yield* Effect.flip(vaults.keepPasskey(id, FIGMA, passkey))).detail).toContain("cannot read");
    expect((yield* itemThere((one) => one.id === "1"))?.login?.fido2Credentials).toEqual(["of-later"]);
  }),
);

it.live("leaves all as it was where another folder cannot be read", () =>
  Effect.gen(function* () {
    const { vaults, id, zone } = yield* open;
    const now = Effect.zip(vaults.list, refsOf({ vaults }, id));
    const before = yield* now;
    const gone = { kind: "folder", id: "gone", name: "Gone" } as const;
    yield* Effect.flip(vaults.change({ id, part: gone, mayWrite: true, zones: onlyIn(yield* zone) }));
    expect(yield* now).toEqual(before);
    expect(before[1]).toContain(FIGMA);
  }),
);

it.live("goes into another zone while it is locked, with what is in it, but to no other folder", () =>
  Effect.gen(function* () {
    const { vaults, id, chosen, zone, place } = yield* open;
    const before = yield* vaults.credentials(id);
    yield* vaults.lock(id);
    const another = yield* zone;
    yield* vaults.change({ ...chosen, zones: onlyIn(another) });
    expect(yield* vaults.list).toMatchObject([{ isOpen: false, part: FOLDER, zones: onlyIn(another) }]);
    expect(yield* place.zones).toEqual(onlyIn(another));
    expect(yield* vaults.credentials(id)).toEqual(before);
    expect(yield* Effect.flip(vaults.change({ ...chosen, part: null }))).toMatchObject({ isLocked: true });
  }),
);

it.live("gives no login while it is turned off, also to who has found its place before, and has them again after", () =>
  Effect.gen(function* () {
    const { vaults, chosen, id, place, turn } = yield* open;
    yield* vaults.change({ ...chosen, mayWrite: true });
    yield* turn(id, "off");
    expect(yield* place.credentials).toEqual([]);
    const writing = yield* Effect.fromNullishOr(place.writing);
    expect(yield* writing.isAllowed).toBe(false);
    for (const refused of [place.open(FIGMA), place.codeNow(REGISTRY), writing.change(FIGMA, PASSWORD)]) {
      expect((yield* Effect.flip(refused)).detail).toContain("is turned off in Settings.");
    }
    yield* turn(id, "on");
    expect((yield* place.credentials).map(({ ref }) => ref)).toContain(FIGMA);
    expect((yield* login(place.open(FIGMA))).password).toBe("figma-pw");
  }),
);

it.live("keeps nothing of a sign-in that came to nothing, and of a vault that is removed", () =>
  Effect.gen(function* () {
    const { vaults, id, fit, names, folders, turn, turnedOff } = yield* open;
    const refused = [
      yield* Effect.flip(vaults.add(wanted({ clientSecret: Redacted.make("wrong") }))),
      yield* Effect.flip(vaults.add(wanted({ password: Redacted.make("wrong") }))),
    ];
    expect(refused.map(({ detail }) => detail)).toEqual([
      "client_id or client_secret is incorrect. Try again.",
      "This isn't the master password",
    ]);
    expect((yield* vaults.list).map((one) => one.id)).toEqual([id]);
    expect([yield* names, yield* folders]).toEqual([[NAME], [id]]);
    yield* turn(id, "off");
    yield* vaults.remove(id);
    yield* fit;
    expect([yield* names, yield* vaults.credentials(id), yield* folders]).toEqual([[], [], []]);
    expect([...(yield* turnedOff)]).toEqual([]);
    // The next one has the name that is free again.
    const next = yield* vaults.add(wanted());
    yield* vaults.change({ id: next.id, part: FOLDER, mayWrite: false, zones: NO_ZONE });
    yield* fit;
    expect(next.name).toBe(NAME);
  }),
);

it.live("gives a second vault a name of its own", () =>
  Effect.gen(function* () {
    const { vaults, fit, names } = yield* open;
    const { id, name } = yield* vaults.add(wanted());
    yield* vaults.change({ id, part: FOLDER, mayWrite: false, zones: NO_ZONE });
    yield* fit;
    expect(yield* names).toEqual([NAME, name]);
    expect((yield* vaults.credentials(id)).map(({ ref }): string => ref)).toEqual([
      `${name}/figma`,
      `${name}/registry`,
    ]);
  }),
);
