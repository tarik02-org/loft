import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { EntityScope } from "./EntityScope.ts";
import { made } from "./newId.ts";
import { NotFound, Rejected } from "./error.ts";
import { McpServerName } from "./McpServer.ts";
import {
  ChooseSkills,
  EditSkill,
  RepositoryAddress,
  RepositoryFolders,
  RepositoryPlace,
  RepositoryRefs,
  Skill,
  SkillFiles,
  SkillName,
  SkillOffer,
  SkillPlace,
  ServerSkills,
  WriteSkill,
} from "./Skill.ts";

const one = { name: SkillName };

/** An upload and the content of files go over plain HTTP, `/api/skill-uploads` and `/api/skill-files/:digest`. */
export class SkillRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(Skill) }),
  Rpc.make("setScope", { payload: { ...one, scope: EntityScope }, error: Schema.Union([NotFound, Rejected]) }),
  Rpc.make("files", { payload: one, success: SkillFiles, error: NotFound }),
  /** The MCP servers that may have skills. */
  Rpc.make("servers", { success: Schema.Array(McpServerName) }),
  /** Those that a server has now, for messages to call. */
  Rpc.make("ofServer", { payload: { server: McpServerName }, success: ServerSkills, error: NotFound }),
  /** What there is to choose from before anybody looks there. */
  Rpc.make("refs", { payload: RepositoryAddress.fields, success: RepositoryRefs, error: Rejected }),
  Rpc.make("folders", {
    payload: { ...RepositoryAddress.fields, ref: RepositoryPlace.fields.ref },
    success: RepositoryFolders,
    error: Rejected,
  }),
  /** Takes nothing yet: a person looks at what is there first. */
  Rpc.make("look", { payload: { place: SkillPlace }, success: SkillOffer, error: Rejected }),
  /** All of it or nothing, and nothing if one of these is another one by now than the person has seen. */
  Rpc.make("choose", { payload: { ...made, ...ChooseSkills.fields }, error: Rejected }),
  Rpc.make("write", { payload: { ...made, ...WriteSkill.fields }, error: Rejected }),
  /** Only one that was written here or uploaded. */
  Rpc.make("edit", { payload: { ...one, ...EditSkill.fields }, error: Schema.Union([NotFound, Rejected]) }),
  /** Looks for a newer version, also of the others from the same source. */
  Rpc.make("check", { payload: one, error: NotFound }),
  /** All of them or none. */
  Rpc.make("remove", { payload: { names: Schema.NonEmptyArray(SkillName) }, error: Rejected }),
).prefix("skills.") {}
