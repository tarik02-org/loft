import { shellAt } from "@loft/domain/CommandShell";

// How each shell is started, by its path. Here is all that they differ in.

export interface ShellStart {
  /** Without one, the shell that `env` names begins as at a sign-in. */
  readonly argv?: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string>>;
}

export interface CommandToStart {
  readonly command: string;
  /** Whether it reads what is typed. One that does not finds nothing to read, or it would wait for good. */
  readonly readsInput: boolean;
}

export const isPowerShell = (path: string) => /^(?:pwsh|powershell)(?:-preview)?$/.test(shellAt(path));

/**
 * What PowerShell is told, with a command in `$loft`. It ends with 1 for whatever a program ended with, so what follows the
 * command sees how that went. What it hands to programs is in UTF-8, which Windows PowerShell does not do by itself.
 */
const RUN_LOFT = [
  "$OutputEncoding = [Text.UTF8Encoding]::new($false)",
  // Read by itself first, or what is wrong in it would be said of what follows it.
  ". ([scriptblock]::Create([scriptblock]::Create($loft).ToString() + \"`n\" + 'if ($?) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 }'))",
];

/** As it stands: only its quotes have a meaning in there, and PowerShell takes some others for the same. */
export const literal = (text: string) => `'${text.replaceAll(/['\u2018-\u201B]/g, "$&$&")}'`;

/** The words that have a shell run a command, for a system that hands on words as they are. */
export const wordsFor = (path: string, command: string): ReadonlyArray<string> =>
  isPowerShell(path)
    ? [path, "-NoLogo", "-NoProfile", "-Command", [`$loft = ${literal(command)}`, ...RUN_LOFT].join("\n")]
    : shellAt(path) === "cmd"
      ? [path, "/d", "/s", "/c", command]
      : [path, "-c", command];

const WITHOUT_INPUT = 'exec "$@" </dev/null';

/** On one line, so that Bash names the lines of the command as they are. */
const forBash = ({ command, readsInput }: CommandToStart) => (readsInput ? command : `exec </dev/null; ${command}`);

const onPosix = (path: string | undefined, start: CommandToStart): ShellStart => {
  if (path === undefined) {
    return { argv: ["bash", "-c", forBash(start)], env: {} };
  }
  const words = wordsFor(path, start.command);
  return { argv: start.readsInput ? words : ["sh", "-c", WITHOUT_INPUT, "sh", ...words], env: {} };
};

// Windows hands on one line, which each program takes apart by rules of its own. So a command goes along in a variable.

const COMMAND = "LOFT_COMMAND";
/** Bash of Git cuts a long argument, and breaks one at new lines. */
const EVAL = `eval -- "unset ${COMMAND}; $${COMMAND}"`;

/** What `cmd` runs, which puts the variable into its place itself. */
const LINE = "LOFT_LINE";
/** Has PowerShell run a script of Loft with the command in `$loft`, in a console that is set to UTF-8. */
const byScript = (path: string, { command, readsInput }: CommandToStart, script: ReadonlyArray<string>): ShellStart => {
  const whole = [`$loft = $env:${COMMAND}`, `Remove-Item Env:${COMMAND}, Env:${LINE}`, ...script].join("\n");
  const encoded = Buffer.from(whole, "utf16le").toString("base64");
  const run = `"${path}" -NoLogo -NoProfile -EncodedCommand ${encoded}${readsInput ? "" : " <NUL"}`;
  return {
    argv: ["cmd.exe", "/d", "/s", "/c", `%${LINE}%`],
    env: { [COMMAND]: command, [LINE]: `chcp 65001 >NUL & ${run}` },
  };
};

// Windows PowerShell puts a mark before what it hands to programs otherwise.
const WITHOUT_MARK = "[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)";

const FILE = "LOFT_FILE";
/**
 * `cmd` takes only one line as an argument, so it gets a file. PowerShell writes that, as `cmd` itself loses what is long
 * or not ASCII, and says nothing.
 */
const inFile = (id: string) => [
  `$env:${FILE} = Join-Path $env:TEMP "loft-${id}.cmd"`,
  `[IO.File]::WriteAllText($env:${FILE}, "@set ""${FILE}="" & echo off\`r\`n" + ($loft -replace "\`r?\`n", "\`r\`n") + "\`r\`n")`,
  `$file = $env:${FILE}`,
  `try { & cmd.exe --% /d /v:off /s /c ""%${FILE}%"" `,
  "} finally { Remove-Item -LiteralPath $file }",
  "exit $LASTEXITCODE",
];

const onWindows = (path: string, start: CommandToStart, id: string): ShellStart => {
  if (isPowerShell(path)) {
    return byScript(path, start, [WITHOUT_MARK, ...RUN_LOFT]);
  }
  if (shellAt(path) === "cmd") {
    return byScript("powershell.exe", start, inFile(id));
  }
  return shellAt(path) === "bash"
    ? { argv: [path, "-c", EVAL], env: { [COMMAND]: forBash(start) } }
    : { argv: wordsFor(path, start.command), env: {} };
};

/** Has a shell run a command. Without a path it is Bash, which only Windows has to be told where to find. */
export const startCommand = (
  shell:
    | { readonly os: "windows"; readonly path: string }
    | { readonly os: "posix"; readonly path?: string | undefined },
  command: CommandToStart,
  /** Of nothing else that runs. */
  id: string,
): ShellStart => (shell.os === "windows" ? onWindows(shell.path, command, id) : onPosix(shell.path, command));

/** Has a shell begin for a person. */
export const startForPerson = (os: string, path: string): ShellStart => {
  if (os !== "windows") {
    return { env: { SHELL: path } };
  }
  const more = isPowerShell(path) ? ["-NoLogo"] : shellAt(path) === "bash" ? ["--login", "-i"] : [];
  return { argv: [path, ...more], env: {} };
};
