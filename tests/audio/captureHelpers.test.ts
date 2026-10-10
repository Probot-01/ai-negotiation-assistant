import { describe, expect, it } from "vitest";
import { floatChannelsToInt16 } from "@/lib/audio/pcm";
import { EchoFilter } from "@/lib/audio/echoFilter";
import { deepgramParams, speakerFor } from "@/lib/audio/audioCapture";

describe("floatChannelsToInt16", () => {
  it("interleaves two channels frame by frame and clamps", () => {
    const mic = new Float32Array([0, 1, -1]);
    const tab = new Float32Array([0.5, 2, -2]);
    expect(Array.from(floatChannelsToInt16([mic, tab]))).toEqual([0, 16383, 32767, 32767, -32768, -32768]);
  });

  it("handles one channel", () => {
    expect(Array.from(floatChannelsToInt16([new Float32Array([0.25])]))).toEqual([8191]);
  });
});

describe("EchoFilter", () => {
  it("drops a mic sentence that repeats what the tab just said", () => {
    const f = new EchoFilter();
    f.addRemote("We can go to forty two thousand if you sign this week.", 1000);
    expect(f.isEcho("we can go to forty two thousand if you sign this week", 2500)).toBe(true);
  });

  it("keeps the user restating their offer, short replies, and old matches", () => {
    const f = new EchoFilter();
    f.addRemote("We can do forty two thousand by Friday.", 1000);
    expect(f.isEcho("So you're saying forty two thousand by Friday, right?", 2000)).toBe(false);
    expect(f.isEcho("forty two thousand", 2000)).toBe(false);
    expect(f.isEcho("we can do forty two thousand by Friday", 20000)).toBe(false);
  });
});

describe("deepgramParams and speakerFor", () => {
  it("asks for multichannel audio in two-channel mode", () => {
    expect(deepgramParams("two-channel", 16000)).toMatchObject({ channels: "2", multichannel: "true", sample_rate: "16000" });
    expect(deepgramParams("mic-only", 48000)).toMatchObject({ channels: "1", multichannel: "false", sample_rate: "48000" });
  });

  it("labels by channel in two-channel mode and by voice in mic-only mode", () => {
    expect(speakerFor("two-channel", { channel: 0, speaker: 3 })).toBe(0);
    expect(speakerFor("two-channel", { channel: 1, speaker: 0 })).toBe(1);
    expect(speakerFor("mic-only", { channel: 0, speaker: 2 })).toBe(2);
  });
});
