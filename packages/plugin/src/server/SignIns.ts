import { Opening } from "../Opening.ts";
import type { SignInService } from "./SignInService.ts";

/** Services that people can sign in to. Connections stay when the plugin stops, and are renewed. */
export class SignIns extends Opening<SignIns, SignInService>()("@loft/plugin/server/SignIns") {}
