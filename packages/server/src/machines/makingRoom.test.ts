import { EnvironmentId } from "@loft/domain/Environment";
import { ProviderId } from "@loft/domain/Template";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, it } from "@effect/vitest";

import type { LeftCheckout } from "../environments/LeftCheckout.ts";
import type { MachineRecord } from "../environments/MachineStore.ts";
import type { MakingRoom } from "../environments/MakingRoom.ts";
import { inTurn, nextForRoom, withFailure } from "./makingRoom.ts";
import type { Sleeping } from "./makingRoom.ts";

const GB = 1024 ** 3;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const KVM = ProviderId.make("kvm");
const MARKS = { below: 50 * GB, until: 75 * GB };
const PUSHED = [{ path: "/work/app", hasChanges: false, commits: [] }];

const asleep = (name: string, lastActiveAt: number, more: Partial<MachineRecord> = {}): MachineRecord => ({
  id: EnvironmentId.make(name),
  name,
  zones: NO_ZONE,
  spec: { provider: KVM, image: "", cpus: 1, memoryMb: 512, setup: "", folders: ["~/work"], retention: {} },
  fromTemplate: { provider: KVM, image: "", cpus: 1, memoryMb: 512, setup: "", folders: ["~/work"], retention: {} },
  renewing: null,
  ref: name,
  projectId: null,
  kept: false,
  state: "cold",
  wanted: "cold",
  leaving: null,
  keepsPrograms: true,
  archivedEarly: false,
  since: lastActiveAt,
  lastActiveAt,
  heldUntil: null,
  awaySince: null,
  problem: null,
  attempts: 0,
  tryAt: null,
  archive: null,
  checkouts: PUSHED,
  queued: null,
  askedBy: null,
  ...more,
});
const sleeping = (record: MachineRecord, { bytes = 2 * GB, ...more }: Partial<Sleeping> = {}): Sleeping => ({
  record,
  bytes,
  needs: bytes,
  isDue: false,
  isSpared: false,
  isUnseen: false,
  ...more,
});
const namesOf = (all: ReadonlyArray<Sleeping>) => inTurn(all).map(({ record }) => record.name);

/** A checkout with a commit that is nowhere else, and the folders of its machine that it was in as that went to sleep. */
const unpushed = (path: string, folders: ReadonlyArray<string>): LeftCheckout => ({
  path,
  hasChanges: false,
  commits: ["one"],
  place: { path, folders },
});

it("begins with the one that nobody used for longest, and ends with those whose work is only there", () => {
  const all = [
    sleeping(asleep("changed", 1, { checkouts: [{ ...unpushed("/home/a/work/b", ["~/work"]), hasChanges: true }] })),
    sleeping(asleep("unpushed", 2, { checkouts: [unpushed("/home/a/work/b", ["~/work"])] })),
    sleeping(asleep("newer", 5)),
    // How large one is does not count.
    sleeping(asleep("older", 4), { bytes: GB }),
  ];
  expect(namesOf(all)).toEqual(["older", "newer", "changed", "unpushed"]);
});

it("takes none that would lose work which its archive does not have, or of which nobody knows that", () => {
  const { spec } = asleep("any", 1);
  const withWork = { spec: { ...spec, folders: ["~/work", "/work"] as const } };
  const outside = { path: "/work/app", hasChanges: false, commits: [] };
  const all = [
    sleeping(asleep("outside", 1, { checkouts: [unpushed("/work/app", [])] })),
    sleeping(asleep("beside", 1, { checkouts: [unpushed("/workshop/app", [])], ...withWork })),
    sleeping(asleep("without a remote", 1, { checkouts: [{ ...outside, hasNoRemote: true }] })),
    sleeping(asleep("not looked", 1, { checkouts: null })),
    sleeping(asleep("one not looked", 1), { isUnseen: true }),
    sleeping(asleep("from before places were kept", 1, { checkouts: [{ ...outside, hasChanges: true }] })),
    sleeping(asleep("no longer a folder", 1, { checkouts: [unpushed("/data/app", ["/data"])] })),
    sleeping(asleep("pushed", 1, { checkouts: [outside] })),
    // Its machine got that folder while it slept.
    sleeping(asleep("a folder by now", 2, { checkouts: [unpushed("/work/app", [])], ...withWork })),
  ];
  expect(namesOf(all)).toEqual(["pushed", "a folder by now"]);
});

it("leaves out one that waits in the queue of many machines, unless that was refused", () => {
  const all = [
    sleeping(asleep("waiting", 1, { queued: { to: "archived", at: 1, refused: null } })),
    sleeping(asleep("refused", 2, { queued: { to: "archived", at: 1, refused: "No" } })),
    sleeping(asleep("free", 3)),
  ];
  expect(namesOf(all)).toEqual(["refused", "free"]);
});

it("goes by the free room of the sandboxes drive to wake one when sleeping ones are on another drive", () => {
  const one = asleep("one", 1);
  // Plenty on the asleep drive, too little on the sandboxes drive to wake 10 GB (+ 5 GB spare).
  const tight = nextForRoom({
    provider: KVM,
    now: 0,
    free: 30 * GB,
    toWake: 12 * GB,
    taken: 10 * GB,
    marks: MARKS,
    room: undefined,
    records: [one],
    sleeping: [sleeping(one, { bytes: 10 * GB })],
  });
  expect(tight?.going?.id).toBeUndefined();
  expect(tight?.stuck?.why).toBe("nothing");

  // Very little on the asleep drive, plenty on the sandboxes drive to wake it.
  const roomy = nextForRoom({
    provider: KVM,
    now: 0,
    free: 2 * GB,
    toWake: 20 * GB,
    taken: 10 * GB,
    marks: MARKS,
    room: undefined,
    records: [one],
    sleeping: [sleeping(one, { bytes: 10 * GB })],
  });
  expect(roomy?.going?.id).toBe(one.id);
});

it("goes by what one needs unpacked to wake it, and by its file for what that frees", () => {
  const one = asleep("one", 1);
  const withFree = (free: number) =>
    nextForRoom({
      provider: KVM,
      now: 0,
      free: free * GB,
      taken: 2 * GB,
      marks: MARKS,
      room: undefined,
      records: [one],
      sleeping: [sleeping(one, { bytes: 2 * GB, needs: 10 * GB })],
    });
  expect(withFree(12)?.stuck?.detail).toContain("needs 15 GB");
  expect(withFree(16)?.going).toEqual({ id: one.id, bytes: 2 * GB });
});

it("takes none that is awake, on its way, kept or needed soon", () => {
  const all = [
    sleeping(asleep("awake", 1, { state: "hot", wanted: "hot" })),
    sleeping(asleep("waking", 1, { wanted: "hot" })),
    sleeping(asleep("leaving", 1, { leaving: "stopping" })),
    sleeping(asleep("away", 1, { awaySince: 1 })),
    sleeping(asleep("kept", 1, { kept: true })),
    sleeping(asleep("needed", 1), { isSpared: true }),
    sleeping(asleep("free", 1)),
  ];
  expect(namesOf(all)).toEqual(["free"]);
});

/** A server whose disk is as full as a test says, where archives take effect as they are told to. */
const server = (names: ReadonlyArray<string>, bytes = 2 * GB) => {
  let room: MakingRoom | undefined;
  let now = 0;
  const due = new Set<string>();
  let others = 0;
  const records = new Map(names.map((name, index) => [name, asleep(name, index)]));
  const change = (name: string, to: Partial<MachineRecord>) => {
    const record = records.get(name);
    if (record !== undefined) {
      records.set(name, { ...record, ...to });
    }
  };
  /** Looks so long later, and answers which one is to go. */
  const look = (free: number, later = MINUTE): string | undefined => {
    now += later;
    const all = [...records.values()];
    const next = nextForRoom({
      provider: KVM,
      now,
      free: free * GB,
      taken: all.filter(({ state }) => state !== "archived").length * bytes + others * GB,
      marks: MARKS,
      room,
      records: all,
      sleeping: all.map((record) => sleeping(record, { bytes, isDue: due.has(record.name) })),
    });
    room = next ?? room;
    if (next?.going) {
      change(next.going.id, { wanted: "archived" });
    }
    return next?.going?.id;
  };
  return {
    look,
    change,
    /** Its time is over. */
    isDue: (name: string) => void due.add(name),
    /** Others fall asleep, and take so much more. */
    othersTake: (more: number) => {
      others += more;
    },
    /** It is through, and that was noticed. */
    archived: (name: string, free: number) => {
      change(name, { state: "archived" });
      look(free);
    },
    failed: (name: string, free: number) => {
      change(name, { wanted: "cold" });
      room = room && withFailure(room, EnvironmentId.make(name), "The storage is full");
      look(free);
    },
    room: () => room,
  };
};

it("archives one after another from the lower mark on until the upper one, and then rests until the lower one", () => {
  const { look, archived, room } = server(["a", "b", "c", "d"], 10 * GB);
  expect(look(51)).toBeUndefined();
  expect(look(49)).toBe("a");
  // As long as one is on its way there is no other.
  expect(look(40)).toBeUndefined();
  archived("a", 59);
  expect(look(59)).toBe("b");
  archived("b", 69);
  expect(look(69)).toBe("c");
  archived("c", 79);
  expect(look(79)).toBeUndefined();
  expect(room()).toMatchObject({ until: expect.any(Number), archived: 3, bytes: 30 * GB, stuck: null });
  expect(look(60)).toBeUndefined();
  expect(look(49)).toBe("d");
  expect(room()).toMatchObject({ until: null, archived: 0 });
});

it("waits for a moment after each, as some disks know late that there is room again", () => {
  const { look, archived } = server(["a", "b"]);
  look(40);
  archived("a", 40);
  expect(look(40, MINUTE / 2)).toBeUndefined();
  expect(look(42, MINUTE / 2)).toBe("b");
});

it("begins with one that fits twice into what is free, and says so if none does", () => {
  const { look, room } = server(["small"], 12 * GB);
  expect(look(14)).toBeUndefined();
  expect(room()?.stuck).toMatchObject({ why: "nothing", detail: expect.stringContaining("small, needs 17 GB") });
  const since = room()?.stuck?.at;
  look(13);
  expect(room()?.stuck?.at).toBe(since);
  // Somebody has made room.
  expect(look(18)).toBe("small");
  expect(room()?.stuck).toBeNull();
});

it("says that a person is needed only below the lower mark", () => {
  const { look, archived, room } = server(["a"]);
  look(49);
  archived("a", 51);
  expect(look(51)).toBeUndefined();
  expect(room()).toMatchObject({ until: expect.any(Number), stuck: null });
  expect(look(49)).toBeUndefined();
  expect(room()).toMatchObject({ until: null, stuck: { why: "nothing" } });
  look(80);
  expect(room()).toMatchObject({ until: expect.any(Number), stuck: null });
});

it("says how many are left that would lose work, and not that there is nothing", () => {
  const { look, change, archived, room } = server(["a", "b", "c", "kept"]);
  change("b", { checkouts: null });
  change("c", { checkouts: [unpushed("/work/app", [])] });
  change("kept", { kept: true, checkouts: null });
  expect(look(40)).toBe("a");
  archived("a", 42);
  expect(look(42)).toBeUndefined();
  expect(room()?.stuck).toMatchObject({ why: "nothing", unsaved: 2, detail: expect.stringContaining("2 sandboxes") });
  // One was pushed, and sleeps again.
  change("c", { checkouts: PUSHED });
  expect(look(42)).toBe("c");
});

it("stops after a few if there is no more room than before, and tries again an hour later", () => {
  const { look, archived, room } = server(["a", "b", "c", "d", "e"]);
  let free = 45;
  for (const name of ["a", "b", "c"]) {
    expect(look(free)).toBe(name);
    free -= 1;
    archived(name, free);
  }
  expect(look(free)).toBeUndefined();
  expect(room()?.stuck?.why).toBe("vain");
  expect(look(free, 30 * MINUTE)).toBeUndefined();
  expect(look(free, 30 * MINUTE)).toBe("d");
});

it("goes on as long as what was archived is free, whatever others take meanwhile", () => {
  const { look, archived, othersTake } = server(["a", "b", "c", "d"]);
  let free = 45;
  for (const name of ["a", "b", "c"]) {
    expect(look(free)).toBe(name);
    // Two are freed, and three fall asleep.
    othersTake(3);
    free -= 1;
    archived(name, free);
  }
  expect(look(free)).toBe("d");
});

it("still archives those whose time is over while it would be in vain for the room, one at a time", () => {
  const { look, archived, isDue, room } = server(["a", "b", "c", "d", "e", "f"]);
  for (const name of ["a", "b", "c"]) {
    look(40);
    archived(name, 40);
  }
  expect(look(40)).toBeUndefined();
  const { stuck } = room() ?? {};
  isDue("e");
  isDue("f");
  expect(look(40)).toBe("e");
  expect(look(40)).toBeUndefined();
  archived("e", 40);
  expect(look(40)).toBe("f");
  archived("f", 40);
  expect(look(40)).toBeUndefined();
  expect(room()).toMatchObject({ archived: 5, stuck });
  expect(look(40, 60 * MINUTE)).toBe("d");
});

it("does not take for in vain what was used up while there was nothing to do", () => {
  const { look, change, archived, room } = server(["a", "b", "c", "d"]);
  change("c", { kept: true });
  change("d", { kept: true });
  look(40);
  archived("a", 42);
  look(42);
  archived("b", 44);
  look(44);
  expect(room()?.stuck?.why).toBe("nothing");
  change("c", { kept: false });
  change("d", { kept: false });
  expect(look(36, DAY)).toBe("c");
  archived("c", 38);
  expect(look(38)).toBe("d");
});

it("goes on as long as each few help, whatever was done before", () => {
  const { look, archived, room } = server(["a", "b", "c", "d", "e", "f", "g"]);
  let free = 30;
  for (const name of ["a", "b", "c", "d", "e", "f"]) {
    expect(look(free)).toBe(name);
    free += name < "d" ? 2 : -1;
    archived(name, free);
  }
  expect(look(free)).toBeUndefined();
  expect(room()?.stuck?.why).toBe("vain");
});

it("leaves out one that could not be archived, and stops for an hour at the second one", () => {
  const { look, failed, archived, room } = server(["a", "b", "c", "d", "e"]);
  expect(look(40)).toBe("a");
  failed("a", 40);
  // Only that one is broken.
  expect(look(40)).toBe("b");
  archived("b", 42);
  expect(look(42)).toBe("c");
  failed("c", 42);
  expect(look(42)).toBe("d");
  failed("d", 42);
  expect(look(42)).toBeUndefined();
  expect(room()?.stuck).toMatchObject({ why: "failed", detail: "The storage is full" });
  expect(look(42, 50 * MINUTE)).toBeUndefined();
  // Those that failed are not to keep it from the others for ever.
  expect(look(42, 10 * MINUTE)).toBe("e");
  archived("e", 44);
  // The storage is there again, as one got through.
  expect(look(44)).toBe("a");
});

it("stops for an hour at the second one that fails while it is in vain, also if that is over by then", () => {
  const { look, archived, failed, isDue, room } = server(["a", "b", "c", "d", "e", "f"]);
  for (const name of ["a", "b", "c"]) {
    look(40);
    archived(name, 40);
  }
  look(40);
  expect(room()?.stuck?.why).toBe("vain");
  isDue("d");
  isDue("e");
  expect(look(40)).toBe("d");
  failed("d", 40);
  expect(look(40)).toBe("e");
  failed("e", 40);
  expect(look(40, 60 * MINUTE)).toBeUndefined();
  expect(room()?.stuck?.why).toBe("failed");
});

it("counts what was freed though others take less meanwhile", () => {
  const { look, archived, othersTake } = server(["a", "b", "c", "d"]);
  let free = 30;
  for (const name of ["a", "b", "c"]) {
    expect(look(free)).toBe(name);
    free += 2;
    archived(name, free);
  }
  othersTake(-10);
  expect(look(free)).toBe("d");
});

it("says why the only one that could go was not archived, and tries it again after an hour", () => {
  const { look, failed, room } = server(["a"]);
  look(40);
  failed("a", 40);
  expect(look(40)).toBeUndefined();
  expect(room()?.stuck).toMatchObject({ why: "failed", detail: "The storage is full" });
  expect(look(40, 60 * MINUTE)).toBe("a");
});

it("does not count one that somebody came back to", () => {
  const { look, change, room } = server(["a", "b"]);
  look(40);
  change("a", { wanted: "hot" });
  look(40);
  expect(room()).toMatchObject({ archived: 0, failed: [], going: null });
  expect(look(40)).toBe("b");
});

it("waits for one that goes into the archive for another reason", () => {
  const { look, change } = server(["a", "b"]);
  change("b", { wanted: "archived" });
  expect(look(40)).toBeUndefined();
  // One that is awake and cannot be packed is tried for ever, and takes no more room by that.
  change("b", { state: "hot", problem: "Its disk is broken" });
  expect(look(40)).toBe("a");
});
