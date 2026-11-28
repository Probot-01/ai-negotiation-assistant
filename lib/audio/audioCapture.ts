'use client'

import { DeepgramStream, type DeepgramResult } from './deepgramStream'
import { EchoFilter } from './echoFilter'
import { PCM_CAPTURE_WORKLET, floatChannelsToInt16 } from './pcm'
import { DEFAULT_LANGUAGE, deepgramLanguageParams, type TranscriptionLanguage } from './languages'

/**
 * two-channel: the mic (you) and the shared tab (them) go to Deepgram as separate channels,
 *   so who said what comes from the channel, not from guessing voices. speakerNum 0 = you, 1 = them.
 * mic-only: no tab audio (in-person meeting, or tab shared without audio). One channel, and
 *   Deepgram tells speakers apart by voice; speakerNum is its diarized speaker number.
 */
export type CaptureMode = 'two-channel' | 'mic-only'
export type CaptureStatus = 'idle' | 'requesting' | 'active' | 'reconnecting' | 'stopped'

export interface AudioCaptureOptions {
  /** Fetches a fresh short-lived Deepgram key. Called again on every reconnect. */
  getDeepgramKey: () => Promise<string>
  /** Speech-to-text language for this meeting. Defaults to English (India). */
  language?: TranscriptionLanguage
  /** voice: the diarized voice within the channel, which tells apart several people on their side. */
  onTranscript: (text: string, speakerNum: number, isFinal: boolean, voice: number) => void
  onError: (error: string) => void
  onStatusChange: (status: CaptureStatus) => void
  onModeChange?: (mode: CaptureMode) => void
  /** Non-fatal information for the user (fallback to mic only, tab sharing stopped, ...). */
  onNotice?: (message: string) => void
  /** A natural pause in the conversation: a good moment to surface non-urgent tips. */
  onPause?: () => void
}

/** Audio kept while reconnecting to Deepgram, in seconds. */
const RECONNECT_BUFFER_SECONDS = 60

export function deepgramParams(
  mode: CaptureMode,
  sampleRate: number,
  language: TranscriptionLanguage = DEFAULT_LANGUAGE,
): Record<string, string> {
  return {
    ...deepgramLanguageParams(language),
    punctuate: 'true',
    smart_format: 'true',
    // In two-channel mode diarization still separates several people on the tab side.
    diarize: 'true',
    interim_results: 'true',
    utterance_end_ms: '1000',
    endpointing: '300',
    vad_events: 'true',
    encoding: 'linear16',
    sample_rate: String(sampleRate),
    channels: mode === 'two-channel' ? '2' : '1',
    multichannel: mode === 'two-channel' ? 'true' : 'false',
  }
}

/** Maps a Deepgram result to the speaker number the live panel uses. */
export function speakerFor(mode: CaptureMode, result: Pick<DeepgramResult, 'channel' | 'speaker'>): number {
  return mode === 'two-channel' ? (result.channel === 0 ? 0 : 1) : result.speaker
}

export class AudioCapture {
  private micStream: MediaStream | null = null
  private tabStream: MediaStream | null = null
  private audioContext: AudioContext | null = null
  private workletNode: AudioWorkletNode | null = null
  private stream: DeepgramStream | null = null
  private workletUrl: string | null = null
  private stopped = false
  private stopping: Promise<void> | null = null

  /** Resolves true once audio is flowing to Deepgram, false if capture couldn't start. */
  async start(options: AudioCaptureOptions): Promise<boolean> {
    this.stopped = false
    this.stopping = null
    options.onStatusChange('requesting')

    try {
      // Your voice. Echo cancellation keeps the call's audio out of the mic where the browser can.
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
        video: false,
      })
      this.micStream.getAudioTracks()[0]?.addEventListener('ended', () => {
        if (this.stopped) return
        options.onError('The microphone was disconnected. Transcription stopped.')
        void this.stop()
        options.onStatusChange('stopped')
      })

      // Their voice: the tab or window running the call. Optional, so in-person meetings work too.
      this.tabStream = await this.requestTabAudio(options)
      const mode: CaptureMode = this.tabStream ? 'two-channel' : 'mic-only'
      options.onModeChange?.(mode)

      // The device's own rate: Firefox can't connect a 48 kHz mic to a 16 kHz context.
      // Deepgram is told the real rate (deepgramParams), so no resampling is needed.
      this.audioContext = new AudioContext()
      const sampleRate = this.audioContext.sampleRate
      if (!this.audioContext.audioWorklet) {
        throw new Error('This browser does not support AudioWorklet. Use a recent Chrome or Edge.')
      }
      this.workletUrl = URL.createObjectURL(new Blob([PCM_CAPTURE_WORKLET], { type: 'application/javascript' }))
      await this.audioContext.audioWorklet.addModule(this.workletUrl)

      const channels = mode === 'two-channel' ? 2 : 1
      this.workletNode = new AudioWorkletNode(this.audioContext, 'pcm-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: channels,
        channelCountMode: 'explicit',
        channelInterpretation: 'discrete',
        // ~100 ms of audio per message to Deepgram.
        processorOptions: { channels, blockFrames: Math.round(sampleRate / 10) },
      })

      const micSource = this.audioContext.createMediaStreamSource(this.micStream)
      if (this.tabStream) {
        const merger = this.audioContext.createChannelMerger(2)
        micSource.connect(merger, 0, 0)
        this.audioContext.createMediaStreamSource(this.tabStream).connect(merger, 0, 1)
        merger.connect(this.workletNode)
      } else {
        micSource.connect(this.workletNode)
      }
      // A silent route to the speakers keeps the browser pulling audio through the worklet.
      const mute = this.audioContext.createGain()
      mute.gain.value = 0
      this.workletNode.connect(mute).connect(this.audioContext.destination)

      const echo = new EchoFilter()
      let reconnecting = false
      this.stream = new DeepgramStream({
        getKey: options.getDeepgramKey,
        params: deepgramParams(mode, sampleRate, options.language),
        maxBufferBytes: sampleRate * 2 * channels * RECONNECT_BUFFER_SECONDS,
        onResult: (result) => {
          const speakerNum = speakerFor(mode, result)
          if (result.isFinal && mode === 'two-channel') {
            const now = Date.now()
            if (result.channel === 1) echo.addRemote(result.text, now)
            else if (echo.isEcho(result.text, now)) {
              // Their words leaking into your mic: clear the interim line, don't add a duplicate.
              options.onTranscript('', speakerNum, true, result.speaker)
              return
            }
          }
          options.onTranscript(result.text, speakerNum, result.isFinal, result.speaker)
        },
        onUtteranceEnd: () => options.onPause?.(),
        onStateChange: (state) => {
          if (state === 'open' && reconnecting && mode === 'mic-only') {
            // A new connection numbers the voices afresh, so "Speaker 1" may now be someone else.
            options.onNotice?.('Transcription reconnected. Speaker numbers may have changed, so check the speaker names.')
          }
          reconnecting = state === 'reconnecting'
          if (state === 'open') options.onStatusChange('active')
          else if (state === 'reconnecting') options.onStatusChange('reconnecting')
          else if (state === 'connecting') options.onStatusChange('requesting')
          else options.onStatusChange('stopped')
        },
        onFatal: (message) => {
          options.onError(message)
          void this.stop()
          options.onStatusChange('stopped')
        },
      })

      this.workletNode.port.onmessage = (e: MessageEvent<Float32Array[]>) => {
        this.stream?.send(floatChannelsToInt16(e.data).buffer as ArrayBuffer)
      }

      await this.stream.start()
      return !this.stopped
    } catch (err) {
      console.error('[AudioCapture] Error:', err)
      void this.stop()
      if (err instanceof Error && err.name === 'NotAllowedError') {
        options.onError('Microphone permission was denied. Allow it in the browser and try again.')
      } else {
        options.onError((err instanceof Error && err.message) || 'Audio capture failed')
      }
      options.onStatusChange('idle')
      return false
    }
  }

  /** Asks to share the call's tab. Returns null (mic-only) if the user cancels or shares no audio. */
  private async requestTabAudio(options: AudioCaptureOptions): Promise<MediaStream | null> {
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true, // browsers require video to offer tab audio; it is stopped right away
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      })
    } catch {
      options.onNotice?.("No tab shared, so only your microphone is recorded. Speakers are told apart by voice.")
      return null
    }
    // The video is never used; stop it so the browser isn't encoding the screen all meeting.
    stream.getVideoTracks().forEach(t => t.stop())
    const audio = stream.getAudioTracks()[0]
    if (!audio) {
      options.onNotice?.('The shared tab had no audio ("Share tab audio" was off), so only your microphone is recorded.')
      return null
    }
    audio.addEventListener('ended', () => {
      if (this.stopped) return
      options.onNotice?.("Tab sharing stopped, so the other side isn't being captured. Stop and start listening to share again.")
    })
    return stream
  }

  /**
   * Stops recording at once, then waits (up to ~2 s) for Deepgram's last results, which still
   * arrive through onTranscript. Calling it again while it waits returns the same promise.
   */
  stop(): Promise<void> {
    if (this.stopping) return this.stopping
    this.stopped = true
    const stream = this.stream
    if (this.workletNode) this.workletNode.port.onmessage = null
    this.workletNode?.disconnect()
    this.micStream?.getTracks().forEach(t => t.stop())
    this.tabStream?.getTracks().forEach(t => t.stop())
    void this.audioContext?.close().catch(() => {})
    if (this.workletUrl) URL.revokeObjectURL(this.workletUrl)

    this.stream = null
    this.workletNode = null
    this.micStream = null
    this.tabStream = null
    this.audioContext = null
    this.workletUrl = null
    this.stopping = (stream?.stop() ?? Promise.resolve()).finally(() => {
      this.stopping = null
    })
    return this.stopping
  }
}
