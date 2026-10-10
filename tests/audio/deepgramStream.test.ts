import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeepgramStream, type DeepgramResult, type StreamState, type WebSocketLike } from "@/lib/audio/deepgramStream";

class FakeSocket implements WebSocketLike {
  readyState = 0;
  sent: unknown[] = [];
  closed = false;
  onopen: WebSocketLike["onopen"] = null;
  onmessage: WebSocketLike["onmessage"] = null;
  onerror: WebSocketLike["onerror"] = null;
  onclose: WebSocketLike["onclose"] = null;
  constructor(public url: string, public protocols: string[]) {}
  send(data: unknown) { this.sent.push(data); }
  close() { this.closed = true; this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.({}); }
  drop() { this.readyState = 3; this.onclose?.({ code: 1006 }); }
  message(data: unknown) { this.onmessage?.({ data: JSON.stringify(data) }); }
}

const chunk = (n: number) => new Uint8Array([n]).buffer;

let sockets: FakeSocket[];
let states: StreamState[];
let results: DeepgramResult[];
let fatal: string[];
let keys: number;

function makeStream(overrides: Partial<ConstructorParameters<typeof DeepgramStream>[0]> = {}) {
  return new DeepgramStream({
    getKey: async () => `key-${++keys}`,
    params: { model: "nova-2", channels: "2", multichannel: "true" },
    onResult: (r) => results.push(r),
    onStateChange: (s) => states.push(s),
    onFatal: (m) => fatal.push(m),
    createSocket: (url, protocols) => {
      const s = new FakeSocket(url, protocols);
      sockets.push(s);
      return s;
    },
    backoffMs: () => 1000,
    ...overrides,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  sockets = [];
  states = [];
  results = [];
  fatal = [];
  keys = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
});

describe("DeepgramStream", () => {
  it("connects with the key as the token subprotocol and the given params", async () => {
    await makeStream().start();
    expect(sockets[0].protocols).toEqual(["token", "key-1"]);
    expect(sockets[0].url).toContain("multichannel=true");
    expect(sockets[0].url).toContain("channels=2");
  });

  it("reports results with their channel and speaker, interim and final", async () => {
    await makeStream().start();
    sockets[0].open();
    sockets[0].message({ type: "Results", channel_index: [1, 2], is_final: false, channel: { alternatives: [{ transcript: "we can do", words: [{ speaker: 0 }] }] } });
    sockets[0].message({ type: "Results", channel_index: [0, 2], is_final: true, channel: { alternatives: [{ transcript: " fine ", words: [] }] } });
    sockets[0].message({ type: "UtteranceEnd", channel: [0, 2] });
    expect(results).toEqual([
      { text: "we can do", channel: 1, speaker: 0, isFinal: false },
      { text: "fine", channel: 0, speaker: 0, isFinal: true },
    ]);
  });

  it("reports natural pauses (UtteranceEnd) with their channel", async () => {
    const pauses: number[] = [];
    await makeStream({ onUtteranceEnd: (c) => pauses.push(c) }).start();
    sockets[0].open();
    sockets[0].message({ type: "UtteranceEnd", channel: [1, 2], last_word_end: 3.2 });
    expect(pauses).toEqual([1]);
    expect(results).toEqual([]);
  });

  it("buffers audio while connecting and sends it in order once open", async () => {
    const stream = makeStream();
    await stream.start();
    stream.send(chunk(1));
    stream.send(chunk(2));
    expect(sockets[0].sent).toEqual([]);
    sockets[0].open();
    stream.send(chunk(3));
    expect(sockets[0].sent.map(b => new Uint8Array(b as ArrayBuffer)[0])).toEqual([1, 2, 3]);
  });

  it("sends KeepAlive while open", async () => {
    await makeStream({ keepAliveMs: 8000 }).start();
    sockets[0].open();
    vi.advanceTimersByTime(8000);
    expect(sockets[0].sent).toContain(JSON.stringify({ type: "KeepAlive" }));
  });

  it("reconnects with a fresh key after a drop and replays audio said during the gap", async () => {
    const stream = makeStream();
    await stream.start();
    sockets[0].open();
    sockets[0].drop();
    expect(states.at(-1)).toBe("reconnecting");

    stream.send(chunk(7));
    await vi.advanceTimersByTimeAsync(1000);
    expect(sockets).toHaveLength(2);
    expect(sockets[1].protocols).toEqual(["token", "key-2"]);

    sockets[1].open();
    expect(states.at(-1)).toBe("open");
    expect(sockets[1].sent.map(b => new Uint8Array(b as ArrayBuffer)[0])).toEqual([7]);
    expect(fatal).toEqual([]);
  });

  it("drops the oldest audio when the buffer is full", async () => {
    const stream = makeStream({ maxBufferBytes: 2 });
    await stream.start();
    [1, 2, 3].forEach(n => stream.send(chunk(n)));
    sockets[0].open();
    expect(sockets[0].sent.map(b => new Uint8Array(b as ArrayBuffer)[0])).toEqual([2, 3]);
  });

  it("gives up after the reconnect limit and reports it", async () => {
    await makeStream({ maxReconnectAttempts: 2 }).start();
    sockets[0].open();
    sockets[0].drop();
    await vi.advanceTimersByTimeAsync(1000);
    sockets[1].drop();
    await vi.advanceTimersByTimeAsync(1000);
    sockets[2].drop();
    expect(fatal).toHaveLength(1);
    expect(fatal[0]).toMatch(/couldn't reconnect/);
    expect(states.at(-1)).toBe("closed");
    await vi.advanceTimersByTimeAsync(10000);
    expect(sockets).toHaveLength(3);
  });

  it("fails fast when it never connects (bad key or blocked network)", async () => {
    await makeStream().start();
    sockets[0].drop();
    await vi.advanceTimersByTimeAsync(1000);
    sockets[1].drop();
    await vi.advanceTimersByTimeAsync(1000);
    sockets[2].drop();
    expect(fatal[0]).toMatch(/Couldn't connect/);
  });

  it("retries when fetching a key fails", async () => {
    let calls = 0;
    await makeStream({ getKey: async () => { if (++calls === 1) throw new Error("500"); return "k"; } }).start();
    expect(sockets).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sockets).toHaveLength(1);
  });

  it("stop() finalizes, closes, and never reconnects", async () => {
    const stream = makeStream();
    await stream.start();
    sockets[0].open();
    stream.stop();
    expect(sockets[0].sent).toContain(JSON.stringify({ type: "CloseStream" }));
    expect(sockets[0].closed).toBe(true);
    sockets[0].onclose?.({ code: 1000 });
    await vi.advanceTimersByTimeAsync(10000);
    expect(sockets).toHaveLength(1);
    expect(states.at(-1)).toBe("closed");
  });
});
