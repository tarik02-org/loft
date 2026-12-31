import type { ZonedTable } from "@loft/database/zones";

export const ENVIRONMENT_ZONES: ZonedTable = {
  table: "environments",
  id: "id",
  named: "environment_zones",
  whose: "environment_id",
};
