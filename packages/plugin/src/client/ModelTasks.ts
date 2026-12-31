import type { ModelTask } from "@loft/domain/ModelTask";

import { Opening } from "../Opening.ts";

/**
 * All that models do beside the conversations. People say in one place which model does which, for everywhere, a zone or
 * a project. The server's half asks with the same task, and `modelOption` (`@loft/domain/Settings`) answers what is said.
 */
export class ModelTasks extends Opening<ModelTasks, ModelTask>()("@loft/plugin/client/ModelTasks") {}
