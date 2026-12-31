export interface Ink {
  fg?: string | undefined;
  bg?: string | undefined;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
}

export interface Run {
  readonly at: number;
  readonly text: string;
  readonly style: Ink;
}

const HUES = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
const COLORS = ["", "bright-"].flatMap((prefix) => HUES.map((name) => `var(--terminal-${prefix}${name})`));

function indexed(index: number) {
  if (index < 16) {
    return COLORS[index];
  }
  if (index >= 232) {
    const gray = 8 + (index - 232) * 10;
    return `rgb(${gray} ${gray} ${gray})`;
  }

  const channel = (scale: number) => {
    const step = Math.floor((index - 16) / scale) % 6;
    return step === 0 ? 0 : 55 + step * 40;
  };
  return `rgb(${channel(36)} ${channel(6)} ${channel(1)})`;
}

function changed(previous: Ink, parameters: string) {
  let ink = { ...previous };
  const codes = parameters.split(";").map(Number);
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i] ?? 0;
    if (code === 0) {
      ink = {};
    } else if (code === 1) {
      ink.bold = true;
    } else if (code === 2) {
      ink.dim = true;
    } else if (code === 3 || code === 23) {
      ink.italic = code === 3;
    } else if (code === 4 || code === 24) {
      ink.underline = code === 4;
    } else if (code === 22) {
      ink.bold = ink.dim = false;
    } else if (code === 39) {
      ink.fg = undefined;
    } else if (code === 49) {
      ink.bg = undefined;
    } else if (code === 38 || code === 48) {
      const mode = codes[++i];
      const size = mode === 5 ? 1 : mode === 2 ? 3 : 0;
      const values = codes.slice(i + 1, i + 1 + size);
      i += size;
      if (size && values.length === size && values.every((value) => value <= 255)) {
        ink[code === 38 ? "fg" : "bg"] = mode === 5 ? indexed(values[0] ?? 0) : `rgb(${values.join(" ")})`;
      }
    } else {
      const basic = code >= 90 ? code - 60 : code;
      if ((basic >= 30 && basic <= 37) || (basic >= 40 && basic <= 47)) {
        ink[basic < 40 ? "fg" : "bg"] = COLORS[(code >= 90 ? 8 : 0) + (basic % 10)];
      }
    }
  }
  return ink;
}

const CONTROL =
  // oxlint-disable-next-line no-control-regex -- OSC, CSI (including a clipped last one), then other controls except tabs and CR
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|(?:\x1b\[|\x9b)(?:([\d;]*)m|[0-?]*[ -/]*(?:[@-~]|$))|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g;

/** Styles can continue on the next line. Keep the offsets in visible text so host marks can be removed afterwards. */
export function ansiReader() {
  let style: Ink = {};
  return (line: string) => {
    let text = "";
    let at = 0;
    const runs: Array<Run> = [];
    const add = (part: string) => {
      if (!part) {
        return;
      }
      runs.push({ at: text.length, text: part, style });
      text += part;
    };

    for (const match of line.matchAll(CONTROL)) {
      add(line.slice(at, match.index));
      at = match.index + match[0].length;
      if (match[1] !== undefined) {
        style = changed(style, match[1]);
      }
    }
    add(line.slice(at));
    return { text, runs };
  };
}
