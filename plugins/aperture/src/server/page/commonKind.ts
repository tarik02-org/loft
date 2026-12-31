/**
 * Has a site make passkeys of the kind that all of them and Bitwarden know, where it takes that. It is not called here: its
 * text runs in pages before anything of theirs does.
 */
export function preferCommonKind(): void {
  const ES256 = -7;
  const { prototype } = CredentialsContainer;
  // oxlint-disable-next-line typescript/unbound-method -- It is called below with what it belongs to.
  const { create } = prototype;
  prototype.create = function createCommon(this: CredentialsContainer, options) {
    const publicKey = options?.publicKey;
    const common = [...(publicKey?.pubKeyCredParams ?? [])].filter(({ alg }) => alg === ES256);
    return create.call(
      this,
      publicKey === undefined || common.length === 0
        ? options
        : { ...options, publicKey: { ...publicKey, pubKeyCredParams: common } },
    );
  };
}
