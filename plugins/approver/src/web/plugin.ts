import { ModelTasks } from "@loft/plugin/client/ModelTasks";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";

import { DESCRIPTION, ID, NAME, TASK } from "../Approver.ts";

export const approverWebPlugin = WebPlugin.make({
  id: ID,
  name: NAME,
  description: DESCRIPTION,
  layer: ModelTasks.add(TASK),
});

export default approverWebPlugin;
