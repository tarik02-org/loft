import { MethodId, ServiceId } from "@loft/domain/Connection";
import type { Service, SignInMethod } from "@loft/domain/Connection";
import type { SignInService } from "@loft/plugin/server/SignInService";

import type { DescribedService } from "./otherServices.ts";

export type Method = SignInService["methods"][number];

const shownMethod = (method: Method): SignInMethod => {
  const { name, hint } = method;
  const id = MethodId.make(method.id);
  switch (method._tag) {
    case "OAuth": {
      const { address = null, client, scopes } = method;
      const { page = null, needsSecret } = client;
      return { _tag: "OAuth", id, name, hint, page, address, needsSecret, scopes };
    }
    case "Token":
      return { _tag: "Token", id, name, hint, page: method.page ?? null };
    case "Login":
      return { _tag: "Login", id, name, hint, page: method.page ?? null, username: method.username };
  }
};

/** What people see of a service that was described. */
export const shownService = ({ id, name, address, isElsewhere, methods, other }: DescribedService): Service => ({
  id: ServiceId.make(id),
  name,
  address,
  isElsewhere,
  methods: methods.map(shownMethod),
  ...(other === undefined ? {} : { other }),
});
