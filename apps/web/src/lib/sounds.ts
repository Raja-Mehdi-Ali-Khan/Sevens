import type { HapticAction } from "./haptics";

type SoundAction = HapticAction | "shuffle" | "deal";

const SOUND_NOTES: Record<Exclude<SoundAction, "shuffle">, number[]> = {
  play: [587],
  pass: [330, 247],
  "round-win": [523, 659],
  "match-win": [523, 659, 784],
  "match-loss": [330, 247],
  deal: [988, 784, 880, 698, 784, 622],
};

const SHUFFLE_BURST_DURATION = 0.14;
const SHUFFLE_BURST_GAP = 0.075;
let audioContext: AudioContext | null = null;
let shuffleNoiseBuffer: AudioBuffer | null = null;

export function playActionSound(action: SoundAction): void {
  if (typeof window === "undefined" || typeof AudioContext === "undefined") {
    return;
  }

  audioContext ??= new AudioContext();
  const context = audioContext;
  if (context.state === "suspended") {
    void context.resume().catch((error: unknown) => {
      console.warn("Unable to resume action sounds", error);
    });
  }

  if (action === "shuffle") {
    playShuffleSound(context, context.currentTime);
    return;
  }

  const startAt = context.currentTime;
  const isDeal = action === "deal";
  const noteGap = isDeal ? 0.065 : 0.11;
  const noteDuration = isDeal ? 0.05 : 0.1;
  const peakVolume = isDeal ? 0.04 : 0.06;
  SOUND_NOTES[action].forEach((frequency, index) => {
    const noteStart = startAt + index * noteGap;
    const oscillator = context.createOscillator();
    const volume = context.createGain();
    oscillator.type = isDeal ? "triangle" : "sine";
    oscillator.frequency.setValueAtTime(frequency, noteStart);
    volume.gain.setValueAtTime(0.0001, noteStart);
    volume.gain.exponentialRampToValueAtTime(peakVolume, noteStart + 0.012);
    volume.gain.exponentialRampToValueAtTime(0.0001, noteStart + noteDuration);
    oscillator.connect(volume);
    volume.connect(context.destination);
    oscillator.start(noteStart);
    oscillator.stop(noteStart + noteDuration);
  });
}

function playShuffleSound(context: AudioContext, startAt: number): void {
  if (shuffleNoiseBuffer === null) {
    const frameCount = Math.ceil(context.sampleRate * SHUFFLE_BURST_DURATION);
    shuffleNoiseBuffer = context.createBuffer(1, frameCount, context.sampleRate);
    const samples = shuffleNoiseBuffer.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = (Math.random() * 2 - 1) * (1 - index / samples.length);
    }
  }

  [1800, 1450, 1150, 900].forEach((frequency, index) => {
    const noteStart = startAt + index * SHUFFLE_BURST_GAP;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const volume = context.createGain();
    source.buffer = shuffleNoiseBuffer;
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(frequency, noteStart);
    filter.Q.setValueAtTime(0.8, noteStart);
    volume.gain.setValueAtTime(0.0001, noteStart);
    volume.gain.exponentialRampToValueAtTime(0.035, noteStart + 0.012);
    volume.gain.exponentialRampToValueAtTime(0.0001, noteStart + SHUFFLE_BURST_DURATION);
    source.connect(filter);
    filter.connect(volume);
    volume.connect(context.destination);
    source.start(noteStart);
    source.stop(noteStart + SHUFFLE_BURST_DURATION);
  });
}
