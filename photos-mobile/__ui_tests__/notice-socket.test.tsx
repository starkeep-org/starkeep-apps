/**
 * The notice connection over React Native's own `WebSocket`, which differs from
 * a browser's: closing a socket before it opened does nothing, and the socket
 * then opens anyway. The native half is a fake that follows
 * `WebSocketModule.kt`. An update of React Native that changes the socket shows
 * here first.
 */
import { DeviceEventEmitter as mockEvents } from "react-native";
import { NoticeSubscriber, noticeTopic, noticeConnectUsername, readNoticeTicketPayload } from "@starkeep/protocol-primitives";
import { brokerSession as mockSession, noticeTicket } from "../__tests__/helpers/fake-notice-cloud";
import type { SyncChannel } from "../src/node";

const NETWORK_MS = 50;

/** What the native module was asked, in order. */
let mockCalls: string[];
/** The protocols each socket asked for. */
let mockProtocols: string[][];
/** The sockets that the server holds open, by React Native's id. */
let mockOpen: Map<number, ReturnType<typeof mockSession>>;

jest.mock("react-native/Libraries/WebSocket/NativeWebSocketModule", () => {
  const emit = (event: string, body: object) => mockEvents.emit(event, body);
  const later = (run: () => void) => setTimeout(run, NETWORK_MS);
  const end = (id: number, code: number) => {
    if (mockOpen.delete(id)) later(() => emit("websocketClosed", { id, code, reason: "" }));
  };
  return {
    __esModule: true,
    default: {
      // `connect` keeps the socket only in `onOpen`, so `close` finds none before.
      connect(_url: string, protocols: string[], _options: object, id: number) {
        mockProtocols.push(protocols);
        later(() => {
          mockOpen.set(
            id,
            mockSession(
              (bytes) => later(() => emit("websocketMessage", { id, type: "binary", data: Buffer.from(bytes).toString("base64") })),
              () => end(id, 1000),
            ),
          );
          emit("websocketOpen", { id, protocol: "mqtt" });
        });
      },
      sendBinary(base64: string, id: number) {
        mockCalls.push("send");
        mockOpen.get(id)?.receive(new Uint8Array(Buffer.from(base64, "base64")));
      },
      close(code: number, _reason: string, id: number) {
        mockCalls.push(mockOpen.has(id) ? "close" : "close without a socket");
        end(id, code);
      },
      send: () => undefined,
      ping: () => undefined,
      addListener: () => undefined,
      removeListeners: () => undefined,
    },
  };
});

let notices: string[];
let ends: string[];
const originalWebSocket = globalThis.WebSocket;

beforeEach(() => {
  jest.useFakeTimers();
  mockCalls = [];
  mockProtocols = [];
  mockOpen = new Map();
  notices = [];
  ends = [];
  // The app's global, which `jest-expo` leaves to the test environment's own.
  globalThis.WebSocket = jest.requireActual("react-native/Libraries/WebSocket/WebSocket").default;
});
afterEach(() => {
  globalThis.WebSocket = originalWebSocket;
  mockEvents.removeAllListeners();
  jest.useRealTimers();
});

const ticket = noticeTicket();
const { p: prefix, lib: library } = readNoticeTicketPayload(ticket.ticket)!;
const topicOf = (channel: SyncChannel) => noticeTopic(prefix, library, channel);

/** The subscriber as the shared connection builds it, on the platform's own socket. */
function subscriber(): NoticeSubscriber {
  return new NoticeSubscriber({
    url: `wss://${ticket.endpoint}/mqtt`,
    clientId: `${ticket.clientIdPrefix}0011223344556677`,
    username: noticeConnectUsername(ticket.authorizer),
    password: ticket.ticket,
    onNotice: (topic, body) => notices.push(`${topic} ${Buffer.from(body).toString()}`),
    onClose: (reason) => ends.push(reason),
  });
}
const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

async function connected(): Promise<NoticeSubscriber> {
  const phone = subscriber();
  const opening = phone.connect();
  await pass(NETWORK_MS * 3);
  await opening;
  const subscribing = phone.subscribe([topicOf("starkeep-drive"), topicOf("photos")]);
  await pass(NETWORK_MS * 2);
  expect(await subscribing).toEqual([1, 1]);
  return phone;
}

it("connects, listens to both channels and receives a notice", async () => {
  await connected();
  expect(mockProtocols).toEqual([["mqtt"]]);
  for (const socket of mockOpen.values()) socket.publish("starkeep-drive", "rows", "computer");
  await pass(NETWORK_MS);
  expect(notices).toEqual([`${topicOf("starkeep-drive")} {"v":1,"kind":"rows","hlc":null,"origin":"computer"}`]);
});

it("closes the socket, and hears nothing after it", async () => {
  const phone = await connected();
  const [socket] = mockOpen.values();
  phone.close();
  socket!.publish("starkeep-drive", "rows", "computer");
  await pass(1_000);
  expect(mockOpen.size).toBe(0);
  expect(notices).toEqual([]);
  expect(ends).toEqual(["local"]);
});

it("reports a socket that the cloud or the network closed", async () => {
  await connected();
  for (const id of [...mockOpen.keys()]) {
    mockOpen.delete(id);
    mockEvents.emit("websocketFailed", { id, message: "Software caused connection abort" });
  }
  expect(ends).toEqual(["closed"]);
});

it("closes a socket that opens after the close, without presenting the ticket", async () => {
  const phone = subscriber();
  const opening = phone.connect().catch((err: Error) => err.message);
  phone.close();
  expect(await opening).toBe("mqtt: connection closed");
  expect(mockCalls).toEqual(["close without a socket"]);
  await pass(1_000);
  expect(mockCalls).not.toContain("send");
  expect(mockOpen.size).toBe(0);
});
