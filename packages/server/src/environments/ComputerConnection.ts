import { Connection } from "@earendil-works/pi-env";

/**
 * To a computer of a person, where what runs has a home folder of its own. A path that begins with `~` means that of the
 * person all the same, as a path says it that is written out.
 */
export class ComputerConnection extends Connection {
  /** Nothing if the computer does not say so. */
  personHome: string | undefined;

  override info(signal?: AbortSignal) {
    return super.info(signal).then((info) => ({ ...info, home: this.personHome ?? info.home }));
  }

  /** The home folder of what runs there. */
  ownHome() {
    return super.info().then(({ home }) => home);
  }
}
