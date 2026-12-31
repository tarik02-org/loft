/** Hosts write line breaks as whoever sent the text had them. */
const plain = (text: string) => text.replaceAll("\r\n", "\n");
/** Whether two texts are the same for whoever reads them. */
export const isSameText = (one: string, other: string): boolean => plain(one) === plain(other);
