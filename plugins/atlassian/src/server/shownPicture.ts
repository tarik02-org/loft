/** What a text in Jira has the address of an attachment for: in the cloud, and in a Data Center. */
export const ATTACHMENTS = String.raw`(?:rest/api/[23]/attachment/content/\d+|secure/attachment/\d+/[^/?#\s]+)`;
const ATTACHMENT = new RegExp(`^https?://[^?#\\s]+/${ATTACHMENTS}$`);

/** Whether Jira shows what is at an address. All else stays a link, as nobody knows who can see it. */
export const isAttachment = (address: string): boolean => ATTACHMENT.test(address);
