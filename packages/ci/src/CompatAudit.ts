import type { CompatKind } from "@loft/utils/Compat";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";

const COMPAT_MODULE = "@loft/utils/Compat";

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

const SchemaException = Schema.Struct({ file: Schema.String, line: Schema.Int, target: Schema.String });

const UnusedSince = Schema.Struct({ ...SchemaException.fields, since: Schema.String });
export type AuditedUnusedSince = typeof UnusedSince.Type;

export interface CompatAuditWarning {
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

export interface CompatAuditReport {
  readonly shims: ReadonlyArray<AuditedCompatShim>;
  readonly unusedSince: ReadonlyArray<AuditedUnusedSince>;
  readonly existingWriters: ReadonlyArray<typeof SchemaException.Type>;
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
  unusedSince: Schema.Array(UnusedSince),
  existingWriters: Schema.Array(SchemaException),
  warnings: Schema.Array(
    Schema.Struct({
      file: Schema.String,
      line: Schema.Int,
      message: Schema.String,
    }),
  ),
});

export const encodeAuditReportJson = Schema.encodeEffect(Schema.fromJsonString(CompatAuditReportSchema, { space: 2 }));

const lineOf = (sourceFile: ts.SourceFile, node: ts.Node): number =>
  sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;

const scriptKindOf = (file: string): ts.ScriptKind => (file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

/** Unwraps parenthesized / `as` / `satisfies` wrappers around a literal expression. */
const unwrapExpression = (expr: ts.Expression): ts.Expression => {
  let current = expr;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isTypeAssertion(current)
  ) {
    current = current.expression;
  }
  return current;
};

const staticStringOf = (expr: ts.Expression): string | undefined => {
  const inner = unwrapExpression(expr);
  if (ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) {
    return inner.text;
  }
  return undefined;
};

const propertyNameOf = (name: ts.PropertyName): string | undefined => {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) {
    return name.text;
  }
  return undefined;
};

interface CompatBindings {
  readonly direct: ReadonlySet<string>;
  readonly namespaces: ReadonlySet<string>;
}

/** Collects local value identifiers bound to `compat` from `@loft/utils/Compat`. */
const compatBindingsIn = (sourceFile: ts.SourceFile): CompatBindings => {
  const direct = new Set<string>();
  const namespaces = new Set<string>();

  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) {
      continue;
    }
    if (stmt.moduleSpecifier.text !== COMPAT_MODULE) {
      continue;
    }

    const clause = stmt.importClause;
    if (clause === undefined || ts.isTypeOnlyImportDeclaration(clause) || clause.namedBindings === undefined) {
      continue;
    }

    if (ts.isNamespaceImport(clause.namedBindings)) {
      namespaces.add(clause.namedBindings.name.text);
      continue;
    }

    for (const element of clause.namedBindings.elements) {
      if (element.isTypeOnly) {
        continue;
      }
      const imported = element.propertyName?.text ?? element.name.text;
      if (imported === "compat") {
        direct.add(element.name.text);
      }
    }
  }

  return { direct, namespaces };
};

const isCompatCallee = (expr: ts.Expression, bindings: CompatBindings): boolean => {
  if (ts.isIdentifier(expr)) {
    return bindings.direct.has(expr.text);
  }
  if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression)) {
    return bindings.namespaces.has(expr.expression.text) && expr.name.text === "compat";
  }
  return false;
};

const scanCompatSource = (
  api: API,
  file: string,
  source: string,
): { readonly shims: ReadonlyArray<AuditedCompatShim>; readonly warnings: ReadonlyArray<CompatAuditWarning> } => {
  using parsed = api.createSourceFile(file, source, { scriptKind: scriptKindOf(file) });
  const { sourceFile } = parsed;
  const bindings = compatBindingsIn(sourceFile);
  if (bindings.direct.size === 0 && bindings.namespaces.size === 0) {
    return { shims: [], warnings: [] };
  }

  const shims: Array<AuditedCompatShim> = [];
  const warnings: Array<CompatAuditWarning> = [];

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && isCompatCallee(node.expression, bindings)) {
      const line = lineOf(sourceFile, node);
      const firstArg = node.arguments[0];
      const metaExpr = firstArg === undefined ? undefined : unwrapExpression(firstArg);

      if (metaExpr === undefined || !ts.isObjectLiteralExpression(metaExpr)) {
        warnings.push({ file, line, message: "Could not statically read compat(...) metadata object literal" });
      } else {
        const values = new Map<string, string>();
        for (const prop of metaExpr.properties) {
          if (!ts.isPropertyAssignment(prop)) {
            continue;
          }
          const key = propertyNameOf(prop.name);
          const value = staticStringOf(prop.initializer);
          if (key !== undefined && value !== undefined) {
            values.set(key, value);
          }
        }

        const since = values.get("since");
        const kind = values.get("kind");
        const description = values.get("description");
        const removeWhen = values.get("removeWhen");

        if (since === undefined || kind === undefined || description === undefined || !VALID_KINDS.has(kind)) {
          warnings.push({
            file,
            line,
            message: "compat(...) call is missing static literal `since`, `kind`, or `description`",
          });
        } else {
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
      }
    }

    node.forEachChild(visit);
  };

  visit(sourceFile);
  return { shims, warnings };
};

/** Extracts all `compat(...)` shim annotations from a TypeScript source file via the TS AST. */
export const extractCompatEntries = (file: string, source: string) => {
  using api = new API();
  return scanCompatSource(api, file, source);
};

const declarationOf = (sourceFile: ts.SourceFile, name: string) => {
  for (const statement of sourceFile.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === name) {
          return declaration;
        }
      }
    }
  }
  return undefined;
};

const setElements = (initializer: ts.Expression | undefined): ReadonlyArray<ts.Expression> | undefined => {
  const init = initializer === undefined ? undefined : unwrapExpression(initializer);
  if (
    init === undefined ||
    !ts.isNewExpression(init) ||
    !ts.isIdentifier(init.expression) ||
    init.expression.text !== "Set"
  ) {
    return undefined;
  }
  const argument = init.arguments?.[0];
  if (argument === undefined) {
    return [];
  }
  const list = unwrapExpression(argument);
  return ts.isArrayLiteralExpression(list) ? list.elements : undefined;
};

const existingWritersIn = (file: string, sourceFile: ts.SourceFile) => {
  const entries: Array<typeof SchemaException.Type> = [];
  const warnings: Array<CompatAuditWarning> = [];
  const declaration = declarationOf(sourceFile, "EXISTING_WRITERS");
  if (declaration === undefined) {
    warnings.push({ file, line: 1, message: "Could not find `EXISTING_WRITERS` declaration" });
    return { entries, warnings };
  }

  const elements = setElements(declaration.initializer);
  if (elements === undefined) {
    warnings.push({
      file,
      line: lineOf(sourceFile, declaration),
      message: "Expected `EXISTING_WRITERS` to be new Set([...])",
    });
    return { entries, warnings };
  }

  for (const item of elements) {
    const line = lineOf(sourceFile, item);
    const target = staticStringOf(item);
    if (target === undefined) {
      warnings.push({ file, line, message: "Entry in `EXISTING_WRITERS` is not a static string" });
    } else {
      entries.push({ file, line, target });
    }
  }

  return { entries, warnings };
};

export const extractUnusedSince = (source: string, file = ADDING_MIGRATIONS_PATH) => {
  using api = new API();
  using parsed = api.createSourceFile(file, source, { scriptKind: ts.ScriptKind.TS });
  return unusedSinceIn(file, parsed.sourceFile);
};

const unusedSinceIn = (
  file: string,
  sourceFile: ts.SourceFile,
): { readonly entries: ReadonlyArray<AuditedUnusedSince>; readonly warnings: ReadonlyArray<CompatAuditWarning> } => {
  const declaration = declarationOf(sourceFile, "UNUSED_SINCE");

  if (declaration === undefined) {
    return {
      entries: [],
      warnings: [{ file, line: 1, message: "Could not find `UNUSED_SINCE` declaration" }],
    };
  }

  const init = declaration.initializer === undefined ? undefined : unwrapExpression(declaration.initializer);
  if (init === undefined || !ts.isObjectLiteralExpression(init)) {
    return {
      entries: [],
      warnings: [
        {
          file,
          line: lineOf(sourceFile, declaration),
          message: "Could not statically read `UNUSED_SINCE` object literal initializer",
        },
      ],
    };
  }

  const entries: Array<AuditedUnusedSince> = [];
  const warnings: Array<CompatAuditWarning> = [];

  for (const prop of init.properties) {
    if (!ts.isPropertyAssignment(prop)) {
      warnings.push({
        file,
        line: lineOf(sourceFile, prop),
        message: "Non-static entry in `UNUSED_SINCE` could not be audited",
      });
      continue;
    }

    const target = propertyNameOf(prop.name);
    const since = staticStringOf(prop.initializer);
    if (target === undefined || since === undefined) {
      warnings.push({
        file,
        line: lineOf(sourceFile, prop),
        message: "Entry in `UNUSED_SINCE` is not a static string pair",
      });
      continue;
    }

    entries.push({ file, line: lineOf(sourceFile, prop), target, since });
  }

  return { entries, warnings };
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

/** Scans the repository for registered `compat(...)` shims and migration exceptions. */
export const auditCompat = Effect.fn("CompatAudit.auditCompat")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const prefix = root.endsWith("/") ? root : `${root}/`;
  const files = (yield* fs.glob(SOURCE_GLOBS, { root: prefix })).toSorted();

  const api = yield* Effect.acquireDisposable(Effect.sync(() => new API()));
  const scanned = yield* Effect.forEach(
    files,
    (file) =>
      Effect.map(fs.readFileString(`${prefix}${file}`), (source) =>
        source.includes(COMPAT_MODULE) ? scanCompatSource(api, file, source) : { shims: [], warnings: [] },
      ),
    { concurrency: 32 },
  );

  // Let missing/unreadable file errors propagate instead of silently reporting zero entries.
  const addingMigrationsText = yield* fs.readFileString(`${prefix}${ADDING_MIGRATIONS_PATH}`);
  using migrations = api.createSourceFile(ADDING_MIGRATIONS_PATH, addingMigrationsText);
  const unused = unusedSinceIn(ADDING_MIGRATIONS_PATH, migrations.sourceFile);
  const writers = existingWritersIn(ADDING_MIGRATIONS_PATH, migrations.sourceFile);
  const shims = scanned.flatMap((entry) => entry.shims);
  const missingRetirement = shims
    .filter(({ removeWhen }) => removeWhen === undefined || removeWhen.trim() === "")
    .map(({ file, line }) => ({ file, line, message: "Give this shim a static `removeWhen` condition" }));

  return {
    shims,
    unusedSince: unused.entries,
    existingWriters: writers.entries,
    warnings: [
      ...scanned.flatMap(({ warnings }) => warnings),
      ...missingRetirement,
      ...unused.warnings,
      ...writers.warnings,
    ],
  } satisfies CompatAuditReport;
}, Effect.scoped);

/** Lists migration exceptions and compat shims, with ages where a date is known. */
export const formatAuditReport = (report: CompatAuditReport, todayMs: number): string => {
  const lines: Array<string> = ["Compat Audit", "============", ""];

  lines.push(`Compat shims (${report.shims.length}):`);
  if (report.shims.length === 0) {
    lines.push("  (none)");
  } else {
    for (const shim of report.shims) {
      lines.push(`  [${shim.kind}] ${shim.since} (${ageLabel(shim.since, todayMs)})  ${shim.file}:${shim.line}`);
      lines.push(`    ${shim.description}`);
      if (shim.removeWhen !== undefined && shim.removeWhen.trim() !== "") {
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

  lines.push("");
  lines.push(`Schema EXISTING_WRITERS (${report.existingWriters.length}):`);
  if (report.existingWriters.length === 0) {
    lines.push("  (none)");
  } else {
    for (const entry of report.existingWriters) {
      lines.push(`  ${entry.file}:${entry.line}`);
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
