import { expect, it } from "vite-plus/test";

import { kindOf } from "./people.ts";

const HERE = "T0AC";
const of = (more: object) => kindOf({ id: "U1", team_id: HERE, ...more }, HERE);

it("takes for a member only who is surely of this workspace", () => {
  expect(of({})).toBe("member");
  // Within an organization, an account is of several workspaces.
  expect(of({ team_id: "T0ORG", enterprise_user: { teams: ["T0ORG", HERE] } })).toBe("member");
  expect(of({ is_restricted: true })).toBe("guest");
  expect(of({ is_restricted: true, is_ultra_restricted: true })).toBe("guest");
});

it("takes people of Slack Connect for strangers, though Slack says of those in a shared channel that they are none", () => {
  expect(of({ team_id: "T0ELSE", is_stranger: false })).toBe("stranger");
  // Of a company that has an organization of its own.
  expect(of({ team_id: "T0ELSE", enterprise_user: { teams: ["T0ELSE"] } })).toBe("stranger");
  expect(of({ is_stranger: true })).toBe("stranger");
  expect(kindOf({ id: "U1" }, HERE)).toBe("stranger");
  expect(of({ deleted: true })).toBe("stranger");
  // A guest of another company is no guest of this one.
  expect(of({ team_id: "T0ELSE", is_restricted: true })).toBe("stranger");
});

it("knows bots by what Slack says, and Slack's own by its ID, as Slack says that it is none", () => {
  expect(of({ is_bot: true })).toBe("bot");
  expect(of({ is_workflow_bot: true })).toBe("bot");
  expect(of({ id: "USLACKBOT", is_bot: false })).toBe("bot");
  expect(of({ name: "deploy-bot" })).toBe("member");
});
