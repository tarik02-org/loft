import type { McpSignInEnd } from "@loft/domain/McpServer";
import { useSignInEnd } from "@loft/plugin/kit/SignIn";
import { showFailure, showToast } from "@loft/ui/toasts";
import { useSearch } from "@tanstack/react-router";
import { useEffect } from "react";

const AT_SERVERS: Readonly<Record<McpSignInEnd, (name: string) => string>> = {
  done: (name) => `Signed in to ${name}`,
  denied: (name) => `Access was declined at ${name}. Nothing has changed.`,
  failed: (name) => `Couldn't sign in to ${name}. Try again, or check the log of Loft's server.`,
  unknown: () => "This sign-in has expired or was started in another browser. Start again.",
};

/** Says how the sign-in went that the browser has just come back from. */
export function SignInEnded() {
  const { mcp, signIn } = useSearch({ from: "__root__" });
  const atService = useSignInEnd();
  const { isGood, says } =
    signIn === undefined
      ? (atService ?? { isGood: false, says: undefined })
      : { isGood: signIn === "done", says: AT_SERVERS[signIn](mcp ?? "the server") };
  useEffect(() => {
    if (says !== undefined) {
      if (isGood) {
        showToast({ says });
      } else {
        showFailure(says, undefined);
      }
    }
  }, [isGood, says]);
  return null;
}
