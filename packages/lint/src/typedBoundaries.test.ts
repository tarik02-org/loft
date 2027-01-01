import { holds } from "./testing/holds.ts";
import { typedBoundaries } from "./typedBoundaries.ts";

const FILE = "packages/server/src/a.ts";

holds("typed-boundaries", typedBoundaries, {
  taken: [
    [
      FILE,
      "const api = () =>\n  // SAFETY: the tools need only this method.\n  ({\n    write,\n  }) as unknown as Api;",
    ],
    [FILE, "const input: unknown = read(); function f(input: string) { return input as Key; }"],
    [FILE, "Object.assign({}, { cause });"],
    [FILE, "const data = input as unknown; const key = 'key' as const;"],
    [FILE, "// SAFETY: the SDK only calls write on this stream.\nconst pipe = input as unknown as Writable;"],
    [FILE, "// SAFETY: this SDK version omits cancel from its declarations.\nuse(input as any);"],
    [FILE, "type Tag = typeof error._tag; type Tags = { [K in '_tag']: K };"],
    [FILE, "// BOUNDARY: older JS clients omit the tag.\nif ('_tag' in error) read(error._tag);"],
    [FILE, "Predicate.isTagged(error, 'Missing'); if (error._tag === 'Missing') returnValue();"],
    [FILE, "Object.assign(new Error(message, { cause }), { name: 'AbortError' });"],
    ["packages/server/src/a.test.ts", "const stub = data as unknown as Service;"],
  ],
  refused: [
    [
      FILE,
      'import { tryPromise as ask } from "effect/Effect"; ask({try: request, catch: cause => cause as ToolFailure})',
    ],

    [FILE, "Effect.tryPromise({try: request, catch: (cause) => cause as ToolFailure});"],
    [FILE, "const input: unknown = read(); const alias = input; use(alias as Job);"],
    [FILE, "try { run() } catch (problem) { use(problem as Job) }"],

    [FILE, "const service = (data as unknown) as Service;"],
    [FILE, "const service = data as any as Service;"],
    [FILE, "// SAFETY: ok\nuse(data as any);"],
    [FILE, "// SAFETY: see above.\nuse(data as any);"],
    [FILE, "// SAFETY: this is a real adapter.\nadapt();\nuse(data as any);"],
    [FILE, "const a = <Service><unknown>data;"],
    [FILE, "const read = (input: unknown) => input as Job;"],
    [FILE, "const input: unknown = read(); use(input as Job);"],
    [FILE, "use(input as never);"],
    [FILE, "const input = read() as unknown; use(input as Job);"],
    [FILE, "const input: unknown = read(); use(input as any as Job);"],
    [FILE, "const job = JSON.parse(text) as Job;"],
    [FILE, "Object.assign(new Error('oops'), { cause });"],
    [FILE, "Object['assign'](failure, {}, { ['cause']: error });"],
    [FILE, "if ('_tag' in cause) read(cause);"],
    [FILE, "typeof error._tag === 'string';"],
    [FILE, "// BOUNDARY:\ntypeof error?.['_tag'] === 'string';"],
  ],
});
