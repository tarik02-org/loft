import * as Schema from "effect/Schema";

export class NotFound extends Schema.TaggedError<NotFound>()(
  "NotFound",
  {
    entity: Schema.Literals([
      "Updatable",
      "UpdatableKind",
      "Zone",
      "Environment",
      "Project",
      "Thread",
      "Terminal",
      "Policy",
      "Preset",
      "Level",
      "Attachment",
      "Computer",
      "Provider",
      "Request",
      "Credential",
      "Card",
      "App",
      "Store",
      "McpServer",
      "Skill",
      "Storage",
      "Subscription",
      "Repository",
      "Template",
      "EnvironmentProvider",
      "Plugin",
      "Service",
      "Content",
      "Part",
      "Message",
      "Profile",
      "Equipment",
      "Theme",
      "Call",
      "Folder",
      "Device",
      "License",
    ]),
    id: Schema.String,
  },
  { httpApiStatus: 404 },
) {
  override get message(): string {
    return `${this.entity} ${this.id} does not exist`;
  }
}

/**
 * What was asked for cannot be: a name is taken, things are of different zones, still in use, or turned off; a request
 * was answered before; a value or an answer is not what it should be, or the store it goes to does not answer.
 */
export class Rejected extends Schema.TaggedError<Rejected>()(
  "Rejected",
  {
    reason: Schema.Literals(["NameTaken", "OutsideZone", "InUse", "TurnedOff", "Answered", "Invalid", "Unavailable"]),
    detail: Schema.String,
  },
  { httpApiStatus: 409 },
) {
  override get message(): string {
    return this.detail;
  }
}
