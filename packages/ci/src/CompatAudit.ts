import type { CompatKind } from "@loft/utils/Compat";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

const VALID_KINDS: ReadonlySet<string> = new Set<CompatKind>(["store", "rpc", "router", "schema", "upgrade"]);

const SOURCE_GLOBS = [
  "packages/*/src/**/*.ts",
  "packages/*/src/**/*.tsx",
  "plugins/*/src/**/*.ts",
  "plugins/*/src/**/*.tsx",
  "!**/*.test.ts",
  "!**/*.test.tsx",
  "!**/testing/**",
  "!**/node_modules/**",
  "!**/dist/**",
];

export const ADDING_MIGRATIONS_PATH = "packages/server/test/addingMigrations.test.ts";

export interface AuditedCompatShim {
  readonly file: string;
  readonly line: number;
  readonly since: string;
  readonly kind: CompatKind;
  readonly description: string;
  readonly removeWhen?: string;
}

export interface AuditedUnusedSince {
  readonly file: string;
  readonly line: number;
  readonly target: string;
  readonly since: string;
}

export interface CompatAuditWarning {
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

export interface CompatAuditReport {
  readonly shims: ReadonlyArray<AuditedCompatShim>;
  readonly unusedSince: ReadonlyArray<AuditedUnusedSince>;
  readonly warnings: ReadonlyArray<CompatAuditWarning>;
}

const CompatAuditReportSchema = Schema.Struct({
  shims: Schema.Array(
    Schema.Struct({
      file: Schema.String,
      line: Schema.Int,
      since: Schema.String,
      kind: Schema.Literals(["store", "rpc", "router", "schema", "upgrade"]),
      description: Schema.String,
      removeWhen: Schema.optionalKey(Schema.String),
    }),
  ),
  unusedSince: Schema.Array(
    Schema.Struct({
      file: Schema.String,
      line: Schema.Int,
      target: Schema.String,
      since: Schema.String,
    }),
  ),
  warnings: Schema.Array(
    Schema.Struct({
      file: Schema.String,
      line: Schema.Int,
      message: Schema.String,
    }),
  ),
});

export const encodeAuditReportJson = Schema.encodeEffect(Schema.fromJsonString(CompatAuditReportSchema, { space: 2 }));

const lineAt = (source: string, index: number): number => source.slice(0, index).split("\n").length;

/** Advances past whitespace and JS comments starting at `pos`. */
const skipTrivia = (source: string, start: number): number => {
  let pos = start;
  while (pos < source.length) {
    const ch = source[pos];
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      pos += 1;
      continue;
    }
    if (ch === "/" && source[pos + 1] === "/") {
      const end = source.indexOf("\n", pos + 2);
      pos = end === -1 ? source.length : end + 1;
      continue;
    }
    if (ch === "/" && source[pos + 1] === "*") {
      const end = source.indexOf("*/", pos + 2);
      pos = end === -1 ? source.length : end + 2;
      continue;
    }
    break;
  }
  return pos;
};

/** Reads a JS string literal (`'...'`, `"..."`, or plain `` `...` `` without interpolation). */
const readStringLiteral = (source: string, start: number): { readonly value: string; readonly end: number } | null => {
  const quote = source[start];
  if (quote !== '"' && quote !== "'" && quote !== "`") {
    return null;
  }

  let value = "";
  let pos = start + 1;
  while (pos < source.length) {
    const ch = source[pos];
    if (ch === "\\") {
      const next = source[pos + 1];
      if (next === undefined) {
        return null;
      }
      if (next === "n") {
        value += "\n";
      } else if (next === "r") {
        value += "\r";
      } else if (next === "t") {
        value += "\t";
      } else {
        value += next;
      }
      pos += 2;
      continue;
    }
    if (quote === "`" && ch === "$" && source[pos + 1] === "{") {
      return null;
    }
    if (ch === quote) {
      return { value, end: pos + 1 };
    }
    value += ch;
    pos += 1;
  }
  return null;
};

/** Skips a balanced expression inside an object literal until the next top-level `,` or `}`. */
const skipValue = (source: string, start: number): number => {
  let pos = start;
  let depth = 0;
  while (pos < source.length) {
    pos = skipTrivia(source, pos);
    const ch = source[pos];
    if (ch === undefined) {
      return pos;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const str = readStringLiteral(source, pos);
      pos = str === null ? pos + 1 : str.end;
      continue;
    }
    if (ch === "{" || ch === "(" || ch === "[") {
      depth += 1;
      pos += 1;
      continue;
    }
    if (ch === "}" || ch === ")" || ch === "]") {
      if (depth === 0) {
        return pos;
      }
      depth -= 1;
      pos += 1;
      continue;
    }
    if (ch === "," && depth === 0) {
      return pos;
    }
    pos += 1;
  }
  return pos;
};

/** Parses top-level string-valued properties of an object literal starting at `{`. */
const readStringProperties = (
  source: string,
  openBrace: number,
): ReadonlyArray<{ readonly key: string; readonly value: string; readonly line: number }> | null => {
  if (source[openBrace] !== "{") {
    return null;
  }

  const properties: Array<{ readonly key: string; readonly value: string; readonly line: number }> = [];
  let pos = openBrace + 1;

  while (pos < source.length) {
    pos = skipTrivia(source, pos);
    if (source[pos] === "}") {
      return properties;
    }

    const keyPos = pos;
    let key: string | null = null;
    if (source[pos] === '"' || source[pos] === "'" || source[pos] === "`") {
      const str = readStringLiteral(source, pos);
      if (str === null) {
        return null;
      }
      key = str.value;
      pos = str.end;
    } else {
      const match = /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*/u.exec(source.slice(pos));
      if (match === null) {
        return null;
      }
      key = match[0];
      pos += match[0].length;
    }

    pos = skipTrivia(source, pos);
    if (source[pos] !== ":") {
      return null;
    }
    pos = skipTrivia(source, pos + 1);

    const str = readStringLiteral(source, pos);
    if (str !== null) {
      properties.push({ key, value: str.value, line: lineAt(source, keyPos) });
      pos = str.end;
    } else {
      pos = skipValue(source, pos);
    }

    pos = skipTrivia(source, pos);
    if (source[pos] === ",") {
      pos += 1;
      continue;
    }
    if (source[pos] === "}") {
      return properties;
    }
    return null;
  }

  return null;
};

const blankSpan = (text: string): string => text.replaceAll(/[^\n]/g, " ");

/** Strips JS line and block comments while preserving string literals and UTF-16 offsets. */
const stripComments = (source: string): string => {
  const parts: Array<string> = [];
  let keptFrom = 0;
  let pos = 0;

  while (pos < source.length) {
    const ch = source[pos];
    if (ch === "/" && source[pos + 1] === "/") {
      const end = source.indexOf("\n", pos + 2);
      const stop = end === -1 ? source.length : end;
      parts.push(source.slice(keptFrom, pos), " ".repeat(stop - pos));
      keptFrom = stop;
      pos = stop;
      continue;
    }
    if (ch === "/" && source[pos + 1] === "*") {
      const end = source.indexOf("*/", pos + 2);
      const stop = end === -1 ? source.length : end + 2;
      parts.push(source.slice(keptFrom, pos), blankSpan(source.slice(pos, stop)));
      keptFrom = stop;
      pos = stop;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      let i = pos + 1;
      while (i < source.length) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      pos = i;
      continue;
    }
    pos += 1;
  }

  parts.push(source.slice(keptFrom));
  return parts.join("");
};

/** Finds local identifiers bound to `compat` imported from `@loft/utils/Compat`. */
const compatCalleesIn = (source: string): ReadonlyArray<string> => {
  const callees: Array<string> = [];
  const withoutComments = stripComments(source);
  const importPattern = /\bimport\s+(?!type\b)([^'"`]+?)\s+from\s+["']@loft\/utils\/Compat["']/g;

  for (const match of withoutComments.matchAll(importPattern)) {
    const clause = match[1] ?? "";
    const namespaceMatch = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(clause);
    if (namespaceMatch?.[1] !== undefined) {
      callees.push(`${namespaceMatch[1]}.compat`);
    }

    const namedMatch = /\{([\s\S]*?)\}/.exec(clause);
    if (namedMatch?.[1] !== undefined) {
      for (const spec of namedMatch[1].split(",")) {
        const cleaned = spec.trim();
        if (cleaned === "" || cleaned.startsWith("type ")) {
          continue;
        }
        const aliasMatch = /^compat(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(cleaned);
        if (aliasMatch !== null) {
          callees.push(aliasMatch[1] ?? "compat");
        }
      }
    }
  }

  return callees;
};

const escapeRegex = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** Computes code regions outside comments and string literals while preserving UTF-16 offsets. */
const codeMask = (source: string): string => {
  const parts: Array<string> = [];
  let keptFrom = 0;
  let pos = 0;

  while (pos < source.length) {
    const ch = source[pos];
    if (ch === "/" && source[pos + 1] === "/") {
      const end = source.indexOf("\n", pos + 2);
      const stop = end === -1 ? source.length : end;
      parts.push(source.slice(keptFrom, pos), " ".repeat(stop - pos));
      keptFrom = stop;
      pos = stop;
      continue;
    }
    if (ch === "/" && source[pos + 1] === "*") {
      const end = source.indexOf("*/", pos + 2);
      const stop = end === -1 ? source.length : end + 2;
      parts.push(source.slice(keptFrom, pos), blankSpan(source.slice(pos, stop)));
      keptFrom = stop;
      pos = stop;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      let i = pos + 1;
      while (i < source.length) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      parts.push(source.slice(keptFrom, pos), blankSpan(source.slice(pos, i)));
      keptFrom = i;
      pos = i;
      continue;
    }
    pos += 1;
  }

  parts.push(source.slice(keptFrom));
  return parts.join("");
};

/** Extracts all `compat(...)` shim annotations from a source file. */
export const extractCompatEntries = (
  file: string,
  source: string,
): { readonly shims: ReadonlyArray<AuditedCompatShim>; readonly warnings: ReadonlyArray<CompatAuditWarning> } => {
  const callees = compatCalleesIn(source);
  if (callees.length === 0) {
    return { shims: [], warnings: [] };
  }

  const masked = codeMask(source);
  const pattern = new RegExp(`(?<![.\\w$])(?:${callees.map(escapeRegex).join("|")})\\s*\\(`, "g");
  const shims: Array<AuditedCompatShim> = [];
  const warnings: Array<CompatAuditWarning> = [];

  for (const match of masked.matchAll(pattern)) {
    const start = match.index;
    const line = lineAt(source, start);
    const openArg = skipTrivia(source, start + match[0].length);
    const props = readStringProperties(source, openArg);

    if (props === null) {
      warnings.push({ file, line, message: "Could not statically read compat(...) metadata object literal" });
      continue;
    }

    const byKey = new Map(props.map(({ key, value }) => [key, value]));
    const since = byKey.get("since");
    const kind = byKey.get("kind");
    const description = byKey.get("description");
    const removeWhen = byKey.get("removeWhen");

    if (since === undefined || kind === undefined || description === undefined || !VALID_KINDS.has(kind)) {
      warnings.push({
        file,
        line,
        message: "compat(...) call is missing static literal `since`, `kind`, or `description`",
      });
      continue;
    }

    shims.push({
      file,
      line,
      since,
      // SAFETY: verified against `VALID_KINDS` directly above.
      kind: kind as CompatKind,
      description,
      ...(removeWhen === undefined ? {} : { removeWhen }),
    });
  }

  return { shims, warnings };
};

/** Extracts `UNUSED_SINCE` entries from `packages/server/test/addingMigrations.test.ts`. */
export const extractUnusedSince = (
  source: string,
  file = ADDING_MIGRATIONS_PATH,
): ReadonlyArray<AuditedUnusedSince> => {
  const match = /\bconst\s+UNUSED_SINCE\b[^=]*=\s*\{/.exec(source);
  if (match === null) {
    return [];
  }

  const openBrace = match.index + match[0].length - 1;
  const props = readStringProperties(source, openBrace);
  if (props === null) {
    return [];
  }

  return props.map(({ key, value, line }) => ({ file, line, target: key, since: value }));
};

/** Formats the age of a `since` version or ISO date relative to `todayMs`. */
export const ageLabel = (since: string, todayMs: number): string => {
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(since);
  const nightly = /-nightly\.(\d{4})(\d{2})(\d{2})\b/.exec(since);
  const parts = iso ?? nightly;
  if (parts === null) {
    return `version ${since}`;
  }

  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  const sinceMs = Date.UTC(year, month - 1, day);
  const days = Math.floor((todayMs - sinceMs) / 86_400_000);

  if (days < 0) {
    return "upcoming";
  }
  if (days === 0) {
    return "today";
  }
  return `${days}d ago`;
};

/** Scans the repository for registered `compat(...)` shims and `UNUSED_SINCE` schema entries. */
export const auditCompat = Effect.fn("CompatAudit.auditCompat")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const prefix = root.endsWith("/") ? root : `${root}/`;
  const files = (yield* fs.glob(SOURCE_GLOBS, { root: prefix })).toSorted();

  const scanned = yield* Effect.forEach(
    files,
    (file) =>
      Effect.map(fs.readFileString(`${prefix}${file}`), (source) =>
        source.includes("@loft/utils/Compat") ? extractCompatEntries(file, source) : { shims: [], warnings: [] },
      ),
    { concurrency: 32 },
  );

  const addingMigrationsText = yield* fs
    .readFileString(`${prefix}${ADDING_MIGRATIONS_PATH}`)
    .pipe(Effect.orElseSucceed(() => ""));

  return {
    shims: scanned.flatMap(({ shims }) => shims),
    unusedSince: extractUnusedSince(addingMigrationsText),
    warnings: scanned.flatMap(({ warnings }) => warnings),
  } satisfies CompatAuditReport;
});

/** Formats a human-readable audit report listing all compat shims and `UNUSED_SINCE` entries with age/version. */
export const formatAuditReport = (report: CompatAuditReport, todayMs: number): string => {
  const lines: Array<string> = ["Compat Audit", "============", ""];

  lines.push(`Compat shims (${report.shims.length}):`);
  if (report.shims.length === 0) {
    lines.push("  (none)");
  } else {
    for (const shim of report.shims) {
      lines.push(`  [${shim.kind}] ${shim.since} (${ageLabel(shim.since, todayMs)})  ${shim.file}:${shim.line}`);
      lines.push(`    ${shim.description}`);
      if (shim.removeWhen !== undefined) {
        lines.push(`    Remove when: ${shim.removeWhen}`);
      }
    }
  }

  lines.push("");
  lines.push(`Schema UNUSED_SINCE (${report.unusedSince.length}):`);
  if (report.unusedSince.length === 0) {
    lines.push("  (none)");
  } else {
    for (const entry of report.unusedSince) {
      lines.push(`  ${entry.since} (${ageLabel(entry.since, todayMs)})  ${entry.file}:${entry.line}`);
      lines.push(`    ${entry.target}`);
    }
  }

  if (report.warnings.length > 0) {
    lines.push("");
    lines.push(`Warnings (${report.warnings.length}):`);
    for (const warning of report.warnings) {
      lines.push(`  ${warning.file}:${warning.line}  ${warning.message}`);
    }
  }

  return lines.join("\n");
};
