import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import type { Machine } from "@loft/domain/Machine";
import { ProviderId, TemplateId } from "@loft/domain/Template";
import { ALL_ZONES } from "@loft/domain/Zones";
import { describe, expect, it } from "vite-plus/test";

import { resolvePlaces } from "./Equipment.tsx";

const SPEC = {
  provider: ProviderId.make("microsandbox:1"),
  image: "node:26",
  cpus: 2,
  memoryMb: 4096,
  setup: "",
  folders: ["~/work"],
  retention: {},
} as const;

const machineOf = (
  environmentId: EnvironmentId,
  cpus: number = SPEC.cpus,
  memoryMb: number = SPEC.memoryMb,
): Machine => ({
  environmentId,
  spec: { ...SPEC, cpus, memoryMb },
  fromTemplate: SPEC,
  projectId: null,
  kept: true,
  state: "hot",
  wanted: "hot",
  keepsPrograms: true,
  isAway: false,
  problem: null,
  heldUntil: null,
  archive: null,
  next: null,
});

const sandbox = (id: string, name: string, isNamed?: true): Environment => ({
  id: EnvironmentId.make(id),
  name: EnvironmentName.make(name),
  target: { _tag: "Made", templateId: TemplateId.make("tpl-1"), ...(isNamed ? { isNamed } : {}) },
  zones: ALL_ZONES,
});

const server = (id: string, name: string, isTurnedOff?: true): Environment => ({
  id: EnvironmentId.make(id),
  name: EnvironmentName.make(name),
  target: { _tag: "Ssh", host: `${name}.internal` },
  zones: ALL_ZONES,
  ...(isTurnedOff ? { isTurnedOff } : {}),
});

describe("resolvePlaces", () => {
  it("shows unnamed sandboxes as sizes and custom-named sandboxes as names", () => {
    const auto = sandbox("env-auto", "sandbox-generic-7ee5");
    const custom = sandbox("env-custom", "api-dev", true);
    const nimbus = server("env-nimbus", "nimbus");
    const off = server("env-off", "retired", true);

    const environments = [auto, custom, nimbus, off];
    const machines = [machineOf(auto.id, 2, 4096), machineOf(custom.id, 4, 8192)];

    expect(resolvePlaces([auto.id], environments, machines)).toEqual({
      names: [],
      sandboxes: [expect.objectContaining({ name: "sandbox-generic-7ee5", cpus: 2, memoryMb: 4096 })],
    });

    expect(resolvePlaces([custom.id], environments, machines)).toEqual({
      names: ["api-dev"],
      sandboxes: [],
    });

    expect(resolvePlaces([auto.id, custom.id, nimbus.id, off.id], environments, machines)).toEqual({
      names: ["api-dev", "nimbus"],
      sandboxes: [expect.objectContaining({ name: "sandbox-generic-7ee5", cpus: 2, memoryMb: 4096 })],
    });
  });
});
