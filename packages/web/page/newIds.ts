// Browsers keep `randomUUID` from a page without TLS, but not the random numbers that it is made of. Without it nothing of
// the app would begin there.

const HEX = 16;

/** Of version 4, by RFC 9562: random but for the version and the variant. */
function randomUUID(): ReturnType<Crypto["randomUUID"]> {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const digits = Array.from(bytes, (byte, index) => {
    const fixed = index === 6 ? (byte & 0x0f) | 0x40 : index === 8 ? (byte & 0x3f) | 0x80 : byte;
    return fixed.toString(HEX).padStart(2, "0");
  }).join("");
  return `${digits.slice(0, 8)}-${digits.slice(8, 12)}-${digits.slice(12, 16)}-${digits.slice(16, 20)}-${digits.slice(20)}`;
}

if (!("randomUUID" in crypto)) {
  Object.assign(crypto, { randomUUID });
}
