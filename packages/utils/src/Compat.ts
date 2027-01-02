/** Boundary layer where a temporary rolling-update compatibility shim belongs (never business logic). */
export type CompatKind = "store" | "rpc" | "router" | "schema" | "upgrade";

/** What is known of a boundary compatibility shim, so that it is taken out once nothing needs it. */
export interface CompatMeta {
  /** Loft version or ISO date (`YYYY-MM-DD`) when the shim was introduced. */
  readonly since: string;
  /** Which boundary layer owns this shim. */
  readonly kind: CompatKind;
  /** What older shape or behavior this shim accepts, and why. */
  readonly description: string;
  /** When it becomes safe to remove this shim (e.g. after the rolling-update window closes). */
  readonly removeWhen: string;
}

/**
 * Zero-overhead boundary marker for a rolling-update compatibility decoder or adapter.
 *
 * Returns `shim` untouched at runtime. `git grep -A8 "compat("` lists them all.
 */
export const compat = <const T>(_meta: CompatMeta, shim: T): T => shim;
