import { expect, it } from "vite-plus/test";

import { PluginActionKind } from "./Access.ts";
import { describeAction, describeThing, thingsInSentence } from "./accessWords.ts";
import { InstanceRef } from "./Equipment.ts";
import { chainOf } from "./Permission.ts";

const called = (name: string) => (name === "silpo" ? "Сільпо" : name);

it("speaks of what people call a server otherwise by that", () => {
  const action = { kind: "tool.call", target: "silpo/search" } as const;
  expect(describeAction({ ...action, called: "Сільпо · search" }, [])).toBe("call Сільпо · search");
  expect(describeAction(action, [])).toBe("call silpo/search");
});

it("says of a call what that one does, where its kind says too little", () => {
  const actions = [{ kind: PluginActionKind.make("coding.push"), does: "push to" }];
  const action = { kind: PluginActionKind.make("coding.push"), target: "acme/app:main" };
  expect(describeAction({ ...action, does: "delete the branch main of acme/app" }, actions)).toBe(
    "delete the branch main of acme/app",
  );
  expect(describeAction(action, actions)).toBe("push to: acme/app:main");
});

it("says so in rules too, and leaves what has no other name", () => {
  const taking = { _tag: "Equipment", ref: InstanceRef.make("mcp/silpo") } as const;
  expect(describeThing({ _tag: "Set", set: "silpo" }, called)).toBe("All tools on Сільпо");
  expect(describeThing({ _tag: "Tool", tool: "silpo/search" }, called)).toBe("Сільпо · search");
  expect(describeThing({ _tag: "Tool", tool: "tracker/search" }, called)).toBe("tracker/search");
  expect(thingsInSentence([taking], called)).toBe("adding Сільпо");
  expect(thingsInSentence([taking])).toBe("adding silpo");
});

it("calls the changing of sandboxes so wherever it is said", () => {
  const [thing] = chainOf({ kind: "tool.call", target: "loft/change_environment" });
  expect([describeThing(thing), thingsInSentence([thing])]).toEqual(["Change sandboxes", "changing sandboxes"]);
});

it("calls the making of sandboxes the same in a rule and in a sentence, and not equipment", () => {
  const [one, all, any] = chainOf({ kind: "environment.create", target: "node" });
  expect([one, all, any].flatMap((thing) => (thing === undefined ? [] : describeThing(thing)))).toEqual([
    "New sandboxes from node",
    "New sandboxes",
    "Add equipment",
  ]);
  expect(thingsInSentence([one])).toBe("new sandboxes from node");
  expect(describeThing({ _tag: "Own", what: "bring", target: "event/tracker" })).toBe("Add equipment: event/tracker");
});

it("describes taking an environment as working in it, and other equipment as adding it", () => {
  expect(describeAction({ kind: "equipment.take", target: "env/nimbus" }, [])).toBe("work in nimbus");
  expect(describeAction({ kind: "equipment.take", target: "env/nimbus", called: "Nimbus" }, [])).toBe("work in Nimbus");
  expect(describeAction({ kind: "equipment.take", target: "mcp/grafana" }, [])).toBe("add mcp/grafana");
  expect(describeAction({ kind: "environment.attach", target: "nimbus" }, [])).toBe("work in nimbus");
});
