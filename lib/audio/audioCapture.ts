'use client'

export interface AudioCaptureOptions {
  onTranscript: (text: string, speakerNum: number, isFinal: boolean) => void
  onError: (error: string) => void
  onStatusChange: (status: 'idle' | 'requesting' | 'active' | 'stopped') => void
  deepgramApiKey: string
}

export class AudioCapture {
  private micStream: MediaStream | null = null
  private systemStream: MediaStream | null = null
  private audioContext: AudioContext | null = null
  private websocket: WebSocket | null = null
  private processor: ScriptProcessorNode | null = null

  async start(options: AudioCaptureOptions) {
    options.onStatusChange('requesting')

    try {
      // Capture microphone (user's voice)
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          sampleRate: 16000
        },
        video: false
      })

      // Capture system audio (other person's voice)
      // This prompts user to share a tab/window/screen
      // Tell user: "Select the tab where the meeting is running 
      // and make sure 'Share tab audio' is checked"
      this.systemStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,  // required by browser but we discard it
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          sampleRate: 16000
        }
      })

      // Mix both streams using Web Audio API
      this.audioContext = new AudioContext({ sampleRate: 16000 })
      
      const micSource = this.audioContext.createMediaStreamSource(this.micStream)
      const systemSource = this.audioContext.createMediaStreamSource(this.systemStream)
      const destination = this.audioContext.createMediaStreamDestination()
      
      micSource.connect(destination)
      systemSource.connect(destination)

      // Connect to Deepgram via WebSocket
      this.websocket = new WebSocket(
        'wss://api.deepgram.com/v1/listen?' + new URLSearchParams({
          model: 'nova-2',
          language: 'en-IN',  // Indian English — better for this use case
          punctuate: 'true',
          diarize: 'true',    // speaker separation
          diarize_version: '2021-07-14.0',
          interim_results: 'true',
          utterance_end_ms: '1000',
          endpointing: '300',
          vad_events: 'true',
          no_delay: 'true',
          encoding: 'linear16',
          sample_rate: '16000',
          channels: '1'
        }),
        ['token', options.deepgramApiKey]
      )

      this.websocket.onopen = () => {
        console.log('[Deepgram] WebSocket connected')
        options.onStatusChange('active')
        
        // Stream audio to Deepgram
        this.processor = this.audioContext!.createScriptProcessor(4096, 1, 1)
        const mixedSource = this.audioContext!.createMediaStreamSource(
          destination.stream
        )
        
        mixedSource.connect(this.processor)
        this.processor.connect(this.audioContext!.destination)
        
        this.processor.onaudioprocess = (e) => {
          if (this.websocket?.readyState === WebSocket.OPEN) {
            // Convert float32 to int16 for Deepgram
            const float32 = e.inputBuffer.getChannelData(0)
            const int16 = new Int16Array(float32.length)
            for (let i = 0; i < float32.length; i++) {
              int16[i] = Math.max(-32768, Math.min(32767, float32[i] * 32768))
            }
            this.websocket.send(int16.buffer)
          }
        }
      }

      this.websocket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data)
          
          if (data.type === 'Results') {
            const transcript = data.channel?.alternatives?.[0]?.transcript
            const isFinal = data.is_final
            const words = data.channel?.alternatives?.[0]?.words || []
            
            if (!isFinal || !transcript?.trim()) return
            
            const speakerNum = words[0]?.speaker ?? 0
            options.onTranscript(transcript.trim(), speakerNum, true)
          }
          
          if (data.type === 'UtteranceEnd') {
            console.log('[Deepgram] Utterance ended — natural pause detected')
          }
        } catch (err) {
          console.error('[Deepgram] Parse error:', err)
        }
      }

      this.websocket.onerror = (err) => {
        console.error('[Deepgram] WebSocket error:', err)
        options.onError('Deepgram connection failed. Check your API key.')
      }

      this.websocket.onclose = () => {
        console.log('[Deepgram] WebSocket closed')
        options.onStatusChange('stopped')
      }

    } catch (err: any) {
      console.error('[AudioCapture] Error:', err)
      
      if (err.name === 'NotAllowedError') {
        options.onError(
          'Microphone or screen share permission denied. ' +
          'Please allow both and try again.'
        )
      } else {
        options.onError(err.message || 'Audio capture failed')
      }
      options.onStatusChange('idle')
    }
  }

  stop() {
    this.processor?.disconnect()
    this.websocket?.close()
    this.micStream?.getTracks().forEach(t => t.stop())
    this.systemStream?.getTracks().forEach(t => t.stop())
    this.audioContext?.close()
    
    this.processor = null
    this.websocket = null
    this.micStream = null
    this.systemStream = null
    this.audioContext = null
  }
}
