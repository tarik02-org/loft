import { useServerKey } from "@loft/client/queries/credentials";
import { scriptCommand, scriptCommandForWindows } from "@loft/domain/ownTls";
import { Command } from "@loft/ui/parts";
import { detectPlatform } from "@tanstack/react-hotkeys";

const PLATFORM = detectPlatform();

/** Brings the program `loft` to this computer and signs in there: `docs/guide/your-computer.md`. */
export function LoginCommand() {
  const { data } = useServerKey();
  if (data === undefined) {
    return null;
  }
  const { origin } = window.location;
  const text =
    PLATFORM === "windows"
      ? scriptCommandForWindows(origin, { path: "/link/windows/login", pin: data.pin })
      : scriptCommand(origin, { path: "/link/login", pin: data.pin });
  return <Command text={text} label="Copy the command that signs in" />;
}
