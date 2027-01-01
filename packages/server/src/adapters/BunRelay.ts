import * as Latch from "effect/Latch";

const HANDSHAKE = 0x16;
const LOOPBACK = "127.0.0.1";
const MAX_PENDING = 8 * 1024 * 1024;

export const destination = (port: number) => ({
  port,
  visitors: new Map<number, string>(),
  empty: Latch.makeUnsafe(true),
});
type Destination = ReturnType<typeof destination>;

interface End {
  other?: Bun.Socket<End>;
  pending: Buffer;
  connecting: boolean;
  finished: boolean;
  closed: boolean;
}
const empty = Buffer.alloc(0);
const fresh = (): End => ({ pending: empty, connecting: false, finished: false, closed: false });

// Bun's raw sockets can write only part of a chunk and cannot pause the reader.
const send = (from: Bun.Socket<End>, chunk: Buffer) => {
  const state = from.data;
  const to = state.other;
  const bytes = state.pending.length === 0 ? chunk : Buffer.concat([state.pending, chunk]);
  const written = to === undefined ? 0 : to.write(bytes);
  if (written < 0 || bytes.length - written > MAX_PENDING) {
    from.terminate();
  } else {
    state.pending = written === bytes.length ? empty : Buffer.from(bytes.subarray(written));
    if (state.finished && state.pending.length === 0) {
      to?.end();
    }
  }
};

const both: Bun.SocketHandler<End> = {
  drain(socket) {
    if (socket.data.other) {
      send(socket.data.other, empty);
    }
  },
  end(socket) {
    socket.data.finished = true;
    if (socket.data.pending.length === 0) {
      socket.data.other?.end();
    }
  },
  error(socket) {
    socket.terminate();
  },
  timeout(socket) {
    socket.terminate();
  },
};

export const relay = (plain: Destination, secure: () => Destination | undefined) => {
  const active = new Set<Bun.Socket<End>>();
  const emptyFront = Latch.makeUnsafe(true);
  const socket: Bun.SocketHandler<End> = {
    ...both,
    open(client) {
      client.data = fresh();
      client.timeout(60);
      active.add(client);
      emptyFront.closeUnsafe();
    },
    close(client) {
      client.data.closed = true;
      client.data.other?.end(client.data.pending);
      active.delete(client);
      if (active.size === 0) {
        emptyFront.openUnsafe();
      }
    },
    data(client, bytes) {
      const state = client.data;
      if (state.connecting) {
        return send(client, bytes);
      }
      const target = bytes[0] === HANDSHAKE ? secure() : plain;
      if (!target) {
        return client.terminate();
      }
      state.connecting = true;
      send(client, bytes);
      let local: number | undefined;
      return Bun.connect<End>({
        hostname: LOOPBACK,
        port: target.port,
        data: fresh(),
        socket: {
          ...both,
          open(upstream) {
            if (state.closed) {
              return upstream.terminate();
            }
            client.timeout(0);
            upstream.timeout(0);
            local = upstream.localPort;
            target.visitors.set(local, client.remoteAddress);
            target.empty.closeUnsafe();
            state.other = upstream;
            upstream.data.other = client;
            send(client, empty);
          },
          data: send,
          close(upstream) {
            if (local !== undefined) {
              target.visitors.delete(local);
            }
            if (target.visitors.size === 0) {
              target.empty.openUnsafe();
            }
            if (!state.closed) {
              client.end(upstream.data.pending);
            }
          },
        },
      }).then(
        () => undefined,
        () => {
          client.terminate();
        },
      );
    },
  };
  return {
    socket,
    drained: emptyFront.await,
    close: () => {
      for (const client of active) {
        client.terminate();
      }
    },
  };
};
