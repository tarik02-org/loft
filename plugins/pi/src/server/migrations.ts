import { createTables } from "./storage/schema.ts";

export const migrations = { "0001_Tables": createTables };
