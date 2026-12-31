import { VaultProblem } from "../Vault.ts";

export const problem = (detail: string, isLocked = false) =>
  new VaultProblem({ detail, ...(isLocked ? { isLocked } : {}) });
