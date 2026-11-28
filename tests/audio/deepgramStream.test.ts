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
    const stopped = stream.stop();
    expect(sockets[0].sent).toContain(JSON.stringify({ type: "CloseStream" }));
    sockets[0].onclose?.({ code: 1000 });
    await stopped;
    expect(sockets[0].closed).toBe(true);
    await vi.advanceTimersByTimeAsync(10000);
    expect(sockets).toHaveLength(1);
    expect(states.at(-1)).toBe("closed");
  });

  it("stop() keeps reporting Deepgram's last results until its closing Metadata", async () => {
    const stream = makeStream();
    await stream.start();
    sockets[0].open();
    let done = false;
    const stopped = stream.stop().then(() => { done = true; });
    stream.send(chunk(9)); // nothing is sent after stop
    expect(sockets[0].closed).toBe(false);

    sockets[0].message({ type: "Results", channel_index: [0, 2], is_final: true, channel: { alternatives: [{ transcript: "last words", words: [] }] } });
    await Promise.resolve();
    expect(done).toBe(false);
    expect(results.map(r => r.text)).toEqual(["last words"]);
    expect(states.at(-1)).not.toBe("closed");

    sockets[0].message({ type: "Metadata", request_id: "r1" });
    await stopped;
    expect(sockets[0].closed).toBe(true);
    expect(states.at(-1)).toBe("closed");
    expect(sockets[0].sent.filter(d => typeof d !== "string")).toEqual([]);
  });

  it("stop() closes anyway after the timeout when Deepgram never answers", async () => {
    const stream = makeStream({ closeTimeoutMs: 2000 });
    await stream.start();
    sockets[0].open();
    let done = false;
    void stream.stop().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(1999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    expect(sockets[0].closed).toBe(true);
    // Late messages after the close are ignored.
    sockets[0].message({ type: "Results", is_final: true, channel: { alternatives: [{ transcript: "too late" }] } });
    expect(results).toEqual([]);
  });

  it("stop() resolves at once when the socket isn't open, and twice returns the same wait", async () => {
    const stream = makeStream();
    await stream.start();
    await stream.stop();
    expect(sockets[0].closed).toBe(true);

    const other = makeStream();
    await other.start();
    sockets[1].open();
    expect(other.stop()).toBe(other.stop());
  });
});

/** A network the test can switch off and on. */
function fakeNetwork(online = true) {
  const listeners = new Set<() => void>();
  return {
    online,
    isOnline() { return this.online; },
    onOnline(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); },
    goOnline() { this.online = true; listeners.forEach(cb => cb()); },
    listenerCount: () => listeners.size,
  };
}

const bytes = (s: FakeSocket) => s.sent.filter(d => typeof d !== "string").map(b => new Uint8Array(b as ArrayBuffer)[0]);

describe("DeepgramStream: network drops", () => {
  it("waits for the network while offline without using up attempts, then reconnects at once", async () => {
    const network = fakeNetwork();
    const stream = makeStream({ network, maxReconnectAttempts: 2, backoffMs: () => 5000 });
    await stream.start();
    sockets[0].open();
    network.online = false;
    sockets[0].drop();
    expect(states.at(-1)).toBe("reconnecting");

    stream.send(chunk(4));
    // A long outage: no attempts, no fatal error.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sockets).toHaveLength(1);
    expect(fatal).toEqual([]);

    network.goOnline();
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets).toHaveLength(2);
    sockets[1].open();
    expect(bytes(sockets[1])).toEqual([4]);
    expect(states.at(-1)).toBe("open");
  });

  it("skips the backoff wait when the network comes back", async () => {
    const network = fakeNetwork();
    const stream = makeStream({ network, backoffMs: () => 8000 });
    await stream.start();
    sockets[0].open();
    sockets[0].drop();
    await vi.advanceTimersByTimeAsync(100);
    expect(sockets).toHaveLength(1);
    network.goOnline();
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets).toHaveLength(2);
    // The old backoff timer doesn't open a third socket.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sockets).toHaveLength(2);
    void stream;
  });

  it("stops listening for the network after stop()", async () => {
    const network = fakeNetwork();
    const stream = makeStream({ network });
    await stream.start();
    expect(network.listenerCount()).toBe(1);
    await stream.stop();
    expect(network.listenerCount()).toBe(0);
    network.goOnline();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sockets).toHaveLength(1);
  });

  it("replaces a socket that stays open but stops answering, and resends the audio it swallowed", async () => {
    const stream = makeStream({ stallTimeoutMs: 15_000 });
    await stream.start();
    sockets[0].open();
    stream.send(chunk(1));
    sockets[0].message({ type: "Results", is_final: false, channel: { alternatives: [{ transcript: "hi" }] } });
    stream.send(chunk(2));
    stream.send(chunk(3));
    await vi.advanceTimersByTimeAsync(14_000);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets[0].closed).toBe(true);
    expect(states.at(-1)).toBe("reconnecting");

    stream.send(chunk(4));
    await vi.advanceTimersByTimeAsync(1000);
    expect(sockets).toHaveLength(2);
    sockets[1].open();
    // Chunk 1 was answered; 2 and 3 were swallowed by the dead socket; 4 came during the gap.
    expect(bytes(sockets[1])).toEqual([2, 3, 4]);
    // The dead socket's late events are ignored.
    sockets[0].drop();
    expect(sockets).toHaveLength(2);
  });

  it("doesn't treat a quiet stretch with no audio sent as a stall", async () => {
    await makeStream({ stallTimeoutMs: 15_000, keepAliveMs: 8000 }).start();
    sockets[0].open();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets).toHaveLength(1);
    expect(sockets[0].closed).toBe(false);
  });

  it("keeps an answering socket however long the meeting runs", async () => {
    const stream = makeStream({ stallTimeoutMs: 15_000 });
    await stream.start();
    sockets[0].open();
    for (let i = 0; i < 60; i++) {
      stream.send(chunk(i));
      await vi.advanceTimersByTimeAsync(1000);
      sockets[0].message({ type: "Results", is_final: false, channel: { alternatives: [{ transcript: "" }] } });
    }
    expect(sockets).toHaveLength(1);
  });
});
