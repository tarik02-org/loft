import { McpServerName } from "@loft/domain/McpServer";
import { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { CalledSkillStoreTest } from "../src/skills/CalledSkillStoreTest.ts";
import { SkillStoreTest } from "../src/skills/SkillStoreTest.ts";
import { CalledSkillGround, calledSkillStoreContract } from "./support/contracts/calledSkillStore.ts";
import { skillStoreContract } from "./support/contracts/skillStore.ts";

skillStoreContract(SkillStoreTest);
calledSkillStoreContract(
  Layer.merge(
    CalledSkillStoreTest,
    Layer.succeed(CalledSkillGround, {
      project: Effect.sync(() => ProjectId.make(crypto.randomUUID())),
      server: Effect.sync(() => McpServerName.make(`s${crypto.randomUUID().slice(0, 8)}`)),
    }),
  ),
);
