/**
 * lib/audio/deepgramStream.ts
 *
 * One live Deepgram connection that survives network blips: KeepAlive during silence,
 * automatic reconnect with a fresh temporary key and backoff, and audio buffered while
 * reconnecting so nothing said during the gap is lost. While the device is offline it waits
 * for the network to come back (without using up reconnect attempts) and reconnects at once
 * when it does. A socket that stays "open" but stops answering (a half-dead connection after
 * Wi-Fi changes) is noticed and replaced, and the audio it swallowed is sent again.
 * Browser-agnostic so it can be tested with a fake socket and a fake network.
 */

export interface WebSocketLike {
  readyState: number;
  send(data: string | ArrayBufferLike | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
}

export interface DeepgramResult {
  text: string;
  /** Audio channel the words came from (0 when sending one channel). */
  channel: number;
  /** Diarized speaker within that channel. */
  speaker: number;
  isFinal: boolean;
}

export type StreamState = "connecting" | "open" | "reconnecting" | "closed";

/** Whether the device has a network, and a way to hear when it comes back. */
export interface NetworkMonitor {
  isOnline(): boolean;
  /** Calls `cb` each time the device comes back online; returns an unsubscribe function. */
  onOnline(cb: () => void): () => void;
}

/** The browser's view of the network (navigator.onLine and the window "online" event). */
export const browserNetwork: NetworkMonitor = {
  isOnline: () => typeof navigator === "undefined" || navigator.onLine !== false,
  onOnline: (cb) => {
    if (typeof window === "undefined") return () => {};
    window.addEventListener("online", cb);
    return () => window.removeEventListener("online", cb);
  },
};

export interface DeepgramStreamOptions {
  /** Returns a fresh short-lived key; called for every (re)connect. */
  getKey: () => Promise<string>;
  /** Query parameters for wss://api.deepgram.com/v1/listen. */
  params: Record<string, string>;
  onResult: (result: DeepgramResult) => void;
  /** Deepgram heard a natural pause (UtteranceEnd) on this channel. */
  onUtteranceEnd?: (channel: number) => void;
  onStateChange: (state: StreamState) => void;
  /** The connection could not be (re)established; the stream has stopped. */
  onFatal: (message: string) => void;
  createSocket?: (url: string, protocols: string[]) => WebSocketLike;
  /** Reconnect attempts after a drop before giving up. */
  maxReconnectAttempts?: number;
  keepAliveMs?: number;
  /** Audio kept while disconnected; the oldest is dropped past this. ~60 s of 2-channel 16 kHz audio. */
  maxBufferBytes?: number;
  backoffMs?: (attempt: number) => number;
  /** Longest stop() waits for Deepgram's last results before closing anyway. */
  closeTimeoutMs?: number;
  /** Defaults to the browser's navigator.onLine and "online" event. */
  network?: NetworkMonitor;
  /**
   * An open socket that has been sent audio but has answered nothing for this long is treated
   * as dead and replaced. Deepgram answers several times a second while it gets audio. 0 turns
   * the check off.
   */
  stallTimeoutMs?: number;
}

const OPEN = 1;
const DEFAULT_BACKOFF = (attempt: number) => Math.min(1000 * 2 ** (attempt - 1), 8000);

export class DeepgramStream {
  private ws: WebSocketLike | null = null;
  private buffer: ArrayBuffer[] = [];
  private bufferedBytes = 0;
  private attempts = 0;
  private everOpened = false;
  private stopped = false;
  private stopping: Promise<void> | null = null;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stallTimer: ReturnType<typeof setInterval> | null = null;
  /** Audio sent since Deepgram last answered; sent again if the socket turns out to be dead. */
  private unanswered: ArrayBuffer[] = [];
  private unansweredBytes = 0;
  private lastAnswerAt = 0;
  private unsubscribeOnline: (() => void) | null = null;
  private waitingForNetwork = false;

  constructor(private readonly opts: DeepgramStreamOptions) {}

  private get network(): NetworkMonitor {
    return this.opts.network ?? browserNetwork;
  }

  private get maxBuffer(): number {
    return this.opts.maxBufferBytes ?? 4_000_000;
  }

  start(): Promise<void> {
    this.stopped = false;
    this.unsubscribeOnline?.();
    // Back online during a backoff wait (or while waiting for the network): reconnect now.
    this.unsubscribeOnline = this.network.onOnline(() => this.reconnectNow());
    return this.connect();
  }

  /** Sends audio now, or buffers it while the connection is down. */
  send(chunk: ArrayBuffer): void {
    if (this.stopped) return;
    if (this.ws && this.ws.readyState === OPEN) {
      this.ws.send(chunk);
      if (this.unanswered.length === 0) this.lastAnswerAt = Date.now();
      this.unanswered.push(chunk);
      this.unansweredBytes += chunk.byteLength;
      while (this.unansweredBytes > this.maxBuffer && this.unanswered.length > 1) {
        this.unansweredBytes -= this.unanswered.shift()!.byteLength;
      }
      return;
    }
    this.bufferChunk(chunk);
  }

  private bufferChunk(chunk: ArrayBuffer): void {
    this.buffer.push(chunk);
    this.bufferedBytes += chunk.byteLength;
    while (this.bufferedBytes > this.maxBuffer && this.buffer.length > 1) {
      this.bufferedBytes -= this.buffer.shift()!.byteLength;
    }
  }

  /**
   * Stops for good. Asks Deepgram to finalize what it has heard (CloseStream) and keeps reporting
   * results until it closes the socket or sends its closing Metadata, at most closeTimeoutMs, so
   * the last words before Stop aren't lost. Resolves once the socket is closed.
   */
  stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    this.stopped = true;
    this.clearTimers();
    this.unsubscribeOnline?.();
    this.unsubscribeOnline = null;
    this.waitingForNetwork = false;
    const ws = this.ws;
    this.ws = null;
    this.buffer = [];
    this.bufferedBytes = 0;
    this.unanswered = [];
    this.unansweredBytes = 0;

    const close = () => {
      try {
        ws?.close(1000, "client stop");
      } catch {
        /* already closed */
      }
    };
    if (!ws || ws.readyState !== OPEN) {
      close();
      this.opts.onStateChange("closed");
      return Promise.resolve();
    }

    this.stopping = new Promise<void>(resolve => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        ws.onmessage = null;
        ws.onclose = null;
        close();
        this.stopping = null;
        this.opts.onStateChange("closed");
        resolve();
      };
      const timer = setTimeout(finish, this.opts.closeTimeoutMs ?? 2000);
      const handleMessage = ws.onmessage;
      ws.onmessage = (ev) => {
        handleMessage?.(ev);
        if (typeof ev.data === "string" && ev.data.includes('"Metadata"')) {
          try {
            if (JSON.parse(ev.data).type === "Metadata") finish();
          } catch {
            /* not JSON */
          }
        }
      };
      ws.onclose = finish;
      try {
        ws.send(JSON.stringify({ type: "CloseStream" }));
      } catch {
        finish();
      }
    });
    return this.stopping;
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    this.opts.onStateChange(this.attempts === 0 && !this.everOpened ? "connecting" : "reconnecting");

    let key: string;
    try {
      key = await this.opts.getKey();
    } catch {
      this.scheduleReconnect();
      return;
    }
    if (this.stopped) return;

    const url = "wss://api.deepgram.com/v1/listen?" + new URLSearchParams(this.opts.params).toString();
    const create = this.opts.createSocket ?? ((u, p) => new WebSocket(u, p) as unknown as WebSocketLike);
    const ws = create(url, ["token", key]);
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.attempts = 0;
      this.everOpened = true;
      this.opts.onStateChange("open");
      // Send what was said while disconnected, oldest first.
      const pending = this.buffer;
      this.buffer = [];
      this.bufferedBytes = 0;
      this.unanswered = [];
      this.unansweredBytes = 0;
      for (const chunk of pending) this.send(chunk);
      this.startKeepAlive(ws);
    };

    ws.onmessage = (ev) => {
      if (this.ws === ws) {
        this.unanswered = [];
        this.unansweredBytes = 0;
        this.lastAnswerAt = Date.now();
      }
      if (typeof ev.data !== "string") return;
      try {
        const data = JSON.parse(ev.data);
        if (data.type === "UtteranceEnd") {
          this.opts.onUtteranceEnd?.(Array.isArray(data.channel) ? Number(data.channel[0]) || 0 : 0);
          return;
        }
        if (data.type !== "Results") return;
        const alt = data.channel?.alternatives?.[0];
        const text = typeof alt?.transcript === "string" ? alt.transcript.trim() : "";
        const channel = Array.isArray(data.channel_index) ? Number(data.channel_index[0]) || 0 : 0;
        const speaker = Number(alt?.words?.[0]?.speaker) || 0;
        this.opts.onResult({ text, channel, speaker, isFinal: Boolean(data.is_final) });
      } catch (err) {
        console.error("[Deepgram] Parse error:", err);
      }
    };

    ws.onerror = () => {
      // onclose always follows; reconnecting is handled there.
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearTimers();
      this.unanswered = [];
      this.unansweredBytes = 0;
      if (this.stopped) return;
      this.scheduleReconnect();
    };
  }

  /** The network is back: skip the rest of the backoff wait and reconnect right away. */
  private reconnectNow(): void {
    if (this.stopped || this.ws) return;
    const wasWaiting = this.waitingForNetwork || this.reconnectTimer !== null;
    if (!wasWaiting) return;
    this.waitingForNetwork = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    // A fresh network deserves a fresh set of attempts.
    if (this.everOpened) this.attempts = 0;
    void this.connect();
  }

  /** The socket looks open but has stopped answering: drop it and resend what it swallowed. */
  private replaceStalledSocket(ws: WebSocketLike): void {
    if (this.ws !== ws || this.stopped) return;
    console.warn("[Deepgram] No answer for a while; reconnecting.");
    this.ws = null;
    this.clearTimers();
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
    try {
      ws.close(4000, "stalled");
    } catch {
      /* already closed */
    }
    const swallowed = this.unanswered;
    const later = this.buffer;
    this.unanswered = [];
    this.unansweredBytes = 0;
    this.buffer = [];
    this.bufferedBytes = 0;
    for (const chunk of [...swallowed, ...later]) this.bufferChunk(chunk);
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    if (!this.network.isOnline()) {
      // Nothing can connect while offline; wait for the "online" event instead of
      // spending reconnect attempts. Audio keeps buffering meanwhile.
      this.waitingForNetwork = true;
      this.opts.onStateChange("reconnecting");
      return;
    }
    this.attempts++;
    // A connection that never opened is most likely a bad key or blocked network: fail fast.
    const max = this.everOpened ? this.opts.maxReconnectAttempts ?? 6 : 2;
    if (this.attempts > max) {
      void this.stop();
      this.opts.onFatal(
        this.everOpened
          ? "Lost the connection to the transcription service and couldn't reconnect."
          : "Couldn't connect to the transcription service. Check the Deepgram key and your network."
      );
      return;
    }
    this.opts.onStateChange("reconnecting");
    const delay = (this.opts.backoffMs ?? DEFAULT_BACKOFF)(this.attempts);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private startKeepAlive(ws: WebSocketLike): void {
    // Deepgram closes a stream after ~10 s without data; KeepAlive covers muted or silent stretches.
    this.keepAliveTimer = setInterval(() => {
      if (ws.readyState === OPEN) ws.send(JSON.stringify({ type: "KeepAlive" }));
    }, this.opts.keepAliveMs ?? 8000);

    const stallMs = this.opts.stallTimeoutMs ?? 20000;
    if (stallMs > 0) {
      this.lastAnswerAt = Date.now();
      this.stallTimer = setInterval(() => {
        if (this.unanswered.length > 0 && Date.now() - this.lastAnswerAt >= stallMs) this.replaceStalledSocket(ws);
      }, Math.min(1000, stallMs));
    }
  }

  private clearTimers(): void {
    if (this.keepAliveTimer) clearInterval(this.keepAliveTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.stallTimer) clearInterval(this.stallTimer);
    this.keepAliveTimer = null;
    this.reconnectTimer = null;
    this.stallTimer = null;
  }
}
