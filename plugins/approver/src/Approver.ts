import type { ModelTask } from "@loft/domain/ModelTask";

export const ID = "approver";
export const NAME = "Approver";
export const DESCRIPTION = "The small model approves what your own messages ask for, so you are asked less.";

export const TASK: ModelTask = { name: `${ID}/model`, title: "Approvals" };
