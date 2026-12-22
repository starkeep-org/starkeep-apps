/**
 * A cloud that offers change notices, in the same process: its settings, its
 * ticket route and the broker that a phone's socket reaches. Core's suites run
 * the shared client against a real MQTT broker; this one speaks just enough of
 * the protocol for Photos' own rules, through core's packet functions.
 *
 * The socket behaves as React Native's does: closing it before it opened does
 * nothing, and it then opens anyway (`close` in `WebSocketModule.kt`).
 */
import {
  encodeChangeNotice,
  encodeNoticeTicket,
  encodeRemainingLength,
  MqttPacketReader,
  noticeClientIdPrefix,
  noticeTopic,
  readNoticeTicketPayload,
  TICKET_LIFETIME_SECONDS,
  utf8Decode,
  utf8Encode,
  type ChangeNoticeKind,
  type MqttPacket,
  type WebSocketLike,
} from "@starkeep/protocol-primitives";
import type { SyncChannel } from "../../src/node";
import type { NoticeCloud } from "../../src/work/notices";

const PREFIX = "sktest";
const LIBRARY = "8f1c2d3e-0000-4000-8000-0000000000aa";

/**
 * One client's bytes in, the broker's bytes out. An answer comes in a later
 * task, as it does from a network, and never inside the client's `send`.
 */
export function brokerSession(send: (bytes: Uint8Array) => void, close: () => void) {
  const reader = new MqttPacketReader();
  const topics = new Set<string>();
  const packet = (first: number, body: readonly number[]) =>
    send(Uint8Array.from([first, ...encodeRemainingLength(body.length), ...body]));
  const reply = (first: number, body: readonly number[]) => void setTimeout(() => packet(first, body), 0);
  let connected = false;
  let endsAt = 0;
  const field = (body: Uint8Array, at: number) => {
    const end = at + 2 + ((body[at]! << 8) | body[at + 1]!);
    return { text: utf8Decode(body.slice(at + 2, end)), end };
  };
  const handle = ({ type, body }: MqttPacket) => {
    if (type === 1) {
      // The client id, the username and the ticket follow ten bytes of header.
      const clientId = field(body, 10);
      const ticket = field(body, field(body, clientId.end).end).text;
      const payload = readNoticeTicketPayload(ticket);
      if (!payload || !clientId.text.startsWith(payload.cid) || payload.exp * 1000 <= Date.now()) return close();
      connected = true;
      endsAt = payload.exp * 1000;
      reply(0x20, [0, 0]);
    } else if (type === 8) {
      const granted: number[] = [];
      for (let at = 2; at < body.length; at += 1) {
        const topic = field(body, at);
        topics.add(topic.text);
        granted.push(1);
        at = topic.end;
      }
      reply(0x90, [body[0]!, body[1]!, ...granted]);
    } else if (type === 12) {
      reply(0xd0, []);
    } else if (type === 14) {
      close();
    }
  };
  return {
    receive: (bytes: Uint8Array) => reader.push(bytes).forEach(handle),
    connected: () => connected,
    /** When the client's ticket ends, and the connection with it. */
    endsAt: () => endsAt,
    /** Deliver a notice, when this client subscribed to its channel. */
    publish(channel: SyncChannel, kind: ChangeNoticeKind, origin: string | null): void {
      const topic = noticeTopic(PREFIX, LIBRARY, channel);
      if (!topics.has(topic)) return;
      const name = utf8Encode(topic);
      const notice = encodeChangeNotice({ v: 1, kind, hlc: null, origin });
      packet(0x32, [name.length >> 8, name.length & 0xff, ...name, 0, 1, ...notice]);
    },
  };
}

/** A ticket for both of the phone's channels, as the cloud signs it. */
export function noticeTicket(channels: readonly string[] = ["starkeep-drive", "photos"], lifeSeconds = TICKET_LIFETIME_SECONDS) {
  const iat = Math.floor(Date.now() / 1000);
  const clientIdPrefix = noticeClientIdPrefix(PREFIX, LIBRARY);
  const exp = iat + lifeSeconds;
  return {
    ticket: encodeNoticeTicket({ v: 1, p: PREFIX, lib: LIBRARY, ch: [...channels], cid: clientIdPrefix, exp }, "key"),
    iat,
    exp,
    channels: [...channels],
    endpoint: "notices.example",
    authorizer: `${PREFIX}-push`,
    clientIdPrefix,
  };
}

export function fakeNoticeCloud() {
  /** What the cloud and the network do now. A test changes it while the phone runs. */
  const state = {
    /** Whether the cloud offers change notices. */
    offers: true,
    /** Every request answers 503. */
    busy: false,
    /** `blocked` drops what the phone sends to the notice endpoint, as some Wi-Fi networks do. */
    endpoint: "open" as "open" | "blocked",
    /** How long a socket takes to open, and the ticket route to answer. */
    openMs: 50,
    ticketMs: 50,
  };
  /** The settings read and the tickets asked for, in milliseconds since the epoch. */
  const asked = { settings: [] as number[], tickets: [] as number[] };
  const sockets = new Set<FakeSocket>();
  /** Connections that the broker accepted, ended ones included. */
  let accepted = 0;

  class FakeSocket implements WebSocketLike {
    binaryType = "blob";
    readyState = 0;
    /** No byte passes any more, and neither side hears of it. */
    lost = false;
    onopen: WebSocketLike["onopen"] = null;
    onmessage: WebSocketLike["onmessage"] = null;
    onclose: WebSocketLike["onclose"] = null;
    onerror: WebSocketLike["onerror"] = null;
    readonly session = brokerSession(
      (bytes) => {
        if (this.readyState === 1 && !this.lost) this.onmessage?.({ data: bytes.slice().buffer });
      },
      () => this.end(),
    );
    constructor() {
      if (state.endpoint === "blocked") return;
      setTimeout(() => {
        this.readyState = 1;
        sockets.add(this);
        this.onopen?.({});
      }, state.openMs);
    }
    send(bytes: Uint8Array): void {
      if (this.lost) return;
      const before = this.session.connected();
      this.session.receive(bytes);
      if (before || !this.session.connected()) return;
      accepted += 1;
      setTimeout(() => !this.lost && this.end(), this.session.endsAt() - Date.now());
    }
    close(): void {
      if (this.readyState === 1) this.end();
    }
    end(): void {
      if (this.readyState !== 1) return;
      this.readyState = 3;
      sockets.delete(this);
      setTimeout(() => this.onclose?.({}), 0);
    }
  }

  const answer = async <T>(body: () => T): Promise<T> => {
    await new Promise((resolve) => setTimeout(resolve, state.ticketMs));
    if (state.busy) throw new Error("the cloud answered 503");
    return body();
  };
  const cloud: NoticeCloud = {
    readPushSettings() {
      asked.settings.push(Date.now());
      return answer(() =>
        state.offers
          ? { v: 1, endpoint: "notices.example", authorizer: `${PREFIX}-push`, topicPrefix: PREFIX }
          : null,
      );
    },
    requestTicket(channels) {
      asked.tickets.push(Date.now());
      return answer(() => (state.offers ? noticeTicket(channels) : null));
    },
  };
  return {
    state,
    asked,
    cloud,
    createSocket: () => new FakeSocket() as WebSocketLike,
    /** The sockets open now, whether the phone still wants them or not. */
    open: () => sockets.size,
    accepted: () => accepted,
    publish(channel: SyncChannel, kind: ChangeNoticeKind, origin: string | null = "computer"): void {
      for (const socket of [...sockets]) socket.session.publish(channel, kind, origin);
    },
    /** Lose every connection without a word, as a phone does that leaves its network. */
    cut(): void {
      for (const socket of sockets) socket.lost = true;
      sockets.clear();
    },
  };
}
export type FakeNoticeCloud = ReturnType<typeof fakeNoticeCloud>;
