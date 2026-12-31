import { expect, it } from "vite-plus/test";

import type { Grant } from "./Auth.ts";
import { EnvironmentId } from "./Environment.ts";
import { actsSomewhere, entersEnvironment, levelsAt, levelsOver, reachesZone } from "./grants.ts";
import type { Level } from "./Level.ts";
import { MadeLevelId } from "./LevelId.ts";
import type { LevelId } from "./LevelId.ts";
import { saying } from "./Permission.ts";
import { ProjectId } from "./Project.ts";
import type { Project } from "./Project.ts";
import { ZoneId } from "./Zone.ts";
import { ALL_ZONES, NO_ZONE, onlyIn } from "./Zones.ts";
import type { Zones } from "./Zones.ts";

const harbour = ProjectId.make("harbour");
const pier = ProjectId.make("pier");
const berth = ProjectId.make("berth");
const vault = ProjectId.make("vault");
const home = ZoneId.make("home");
const office = ZoneId.make("office");

const at = (zoneId: ZoneId, ...line: ReadonlyArray<ProjectId>) => line.map((id) => ({ id, zoneId }));
const everywhere = (level: LevelId): Grant => ({ level, reach: { _tag: "Everywhere" } });
const inProjects = (level: LevelId, ...projectIds: ReadonlyArray<ProjectId>): Grant => ({
  level,
  reach: { _tag: "Projects", projectIds },
});
const inZones = (level: LevelId, ...zoneIds: ReadonlyArray<ZoneId>): Grant => ({
  level,
  reach: { _tag: "Zones", zoneIds },
});
const levels = (limits: ReadonlyArray<Grant>, line: ReturnType<typeof at>) =>
  levelsAt(limits, line, []).map(({ id }) => id);

it("goes by the nearest place: a project, what it is inside of, its zone, then everywhere, in whatever order they stand", () => {
  const all = [everywhere("read"), inZones("ask", home), inProjects("work", harbour), inProjects("full", berth)];
  for (const limits of [all, all.toReversed()]) {
    expect(levels(limits, at(home, harbour, pier, berth))).toEqual(["full"]);
    expect(levels(limits, at(home, harbour, pier))).toEqual(["work"]);
    expect(levels(limits, at(home, harbour))).toEqual(["work"]);
    expect(levels(limits, at(home, vault))).toEqual(["ask"]);
    expect(levels(limits, at(office, vault))).toEqual(["read"]);
  }
});

it("lets a nearer place say less than one around it", () => {
  const limits = [inProjects("work", harbour), inProjects("read", pier)];
  expect(levels(limits, at(home, harbour))).toEqual(["work"]);
  expect(levels(limits, at(home, harbour, pier, berth))).toEqual(["read"]);
});

it("reaches nothing where no place is about it", () => {
  const limits = [inProjects("work", pier), inZones("ask", home)];
  expect(levels(limits, at(office, harbour))).toEqual([]);
  expect(levels([], at(home, harbour))).toEqual([]);
  // One that is not there any more.
  expect(levels([everywhere("work")], at(home))).toEqual([]);
});

it("has all that are equally near, of which the strictest counts", () => {
  const limits = [inProjects("work", pier), inProjects("read", harbour, pier)];
  expect(levels(limits, at(home, harbour, pier))).toEqual(["work", "read"]);
});

it("holds an agent that it does not reach to the least of all its levels, and to reading without any", () => {
  const limits = [inProjects("work", harbour), inProjects("ask", pier)];
  const over = (line: ReturnType<typeof at>) => levelsOver(limits, line, []).map(({ id }) => id);
  expect(over(at(home, vault))).toEqual(["work", "ask"]);
  expect(over(at(home, harbour))).toEqual(["work"]);
  expect(levelsOver([], at(home, harbour), []).map(({ id }) => id)).toEqual(["read"]);
});

it("knows whether it does anything but read anywhere, and which zones it reaches", () => {
  expect(actsSomewhere([everywhere("read")], [])).toBe(false);
  expect(actsSomewhere([everywhere("read"), inProjects("ask", pier)], [])).toBe(true);
  const limits = [inProjects("work", pier), inZones("read", home)];
  expect([home, office, null].map((zoneId) => reachesZone(limits, zoneId))).toEqual([true, false, true]);
  expect([home, null].map((zoneId) => reachesZone([inProjects("work", pier)], zoneId))).toEqual([false, false]);
});

const nas = EnvironmentId.make("nas");
const laptop = EnvironmentId.make("laptop");
const having = (id: ProjectId, zoneId: ZoneId, ...environmentIds: ReadonlyArray<EnvironmentId>): Project => ({
  id,
  name: id,
  isNamed: true,
  parentId: null,
  zoneId,
  settings: {},
  environmentIds,
  equipment: [],
  pin: null,
  settled: false,
  snoozedUntil: null,
  createdAt: 0,
  touchedAt: 0,
  reopenedAt: null,
  settlesOnlyByHand: false,
});
const enters = (
  limits: ReadonlyArray<Grant>,
  {
    id = nas,
    zones = NO_ZONE,
    projects = [],
    made = [],
  }: {
    readonly id?: EnvironmentId;
    readonly zones?: Zones;
    readonly projects?: ReadonlyArray<Project>;
    readonly made?: ReadonlyArray<Level>;
  } = {},
) => {
  const target = id === laptop ? { _tag: "Computer" as const } : { _tag: "Ssh" as const, host: "nas" };
  return entersEnvironment(limits, { id, zones, target }, new Map(projects.map((one) => [one.id, one])), made);
};

it("lets somebody have a shell only where nobody would have to be asked", () => {
  expect(enters([everywhere("full")])).toBe(true);
  for (const level of ["work", "colleague", "ask", "read"] as const) {
    expect([level, enters([everywhere(level)])]).toEqual([level, false]);
  }
  expect(enters([])).toBe(false);
});

it("gets to an environment by a project that has it, and to another one by its zones", () => {
  const projects = [having(harbour, home, nas), having(vault, office, nas)];
  expect(enters([inProjects("full", harbour)], { projects })).toBe(true);
  expect(enters([inProjects("full", pier)], { projects })).toBe(false);
  expect(enters([inProjects("full", harbour)])).toBe(false);
  // The nearest place counts: here nobody gets in by the only project that has it.
  const limits = [everywhere("full"), inProjects("read", vault)];
  expect(enters(limits, { projects: [having(vault, office, nas)] })).toBe(false);
  expect(enters(limits, { projects })).toBe(true);
  expect(enters([inZones("full", home)], { zones: onlyIn(home) })).toBe(true);
  expect(enters([inZones("full", home)], { zones: onlyIn(office) })).toBe(false);
  // One that is in all zones is reached by any of them, but by one that is excepted.
  expect(enters([inZones("full", home)], { zones: ALL_ZONES })).toBe(true);
  expect(enters([inZones("full", home)], { zones: { _tag: "All", except: [home] } })).toBe(false);
});

it("asks more of a level for somebody's whole computer", () => {
  const commands: Level = {
    id: MadeLevelId.make("00000000-0000-4000-8000-00000000c0de"),
    name: "Commands",
    lines: saying("allow", "files.read", "files.change", "commands"),
    replacedBy: null,
  };
  expect(enters([everywhere(commands.id)], { made: [commands] })).toBe(true);
  expect(enters([everywhere(commands.id)], { id: laptop, made: [commands] })).toBe(false);
  expect(enters([everywhere("full")], { id: laptop })).toBe(true);
});
