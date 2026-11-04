import ToneSynthesizer from "./ToneSynthesizer.js";
// Simple one-pole lowpass (for final smoothing)
class OnePoleLP {
    a;
    z;
    constructor(sampleRate, cutoffHz) {
        this.a = Math.exp(-2 * Math.PI * cutoffHz / sampleRate);
        this.z = 0;
    }
    process(x) {
        this.z = this.z * this.a + (1 - this.a) * x;
        return this.z;
    }
}
/*
Pure-JavaScript realistic piano note synthesizer
Returns Float32Array of samples for a given MIDI note, duration (s), velocity [0..1]
No external libraries. Aims for 'soundfont' quality using additive + modal synthesis
Techniques included:
 - Harmonic partials with string inharmonicity
 - Per-partial damping (frequency-dependent)
 - Hammer strike / excitation envelope
 - Two-string (duo) detuning to emulate real pianos
 - Simple soundboard modal resonators (sum of damped sinusoids)
 - Key/hammer noise and sympathetic resonance (simplified)
 - Final subtle lowpass to emulate air/recording

Usage:
  const samples = synthesizeNote(60, 3.0, 0.9, 44100); // MIDI middle C, 3s, loud
  // samples is Float32Array (mono). You can play using AudioContext or export to WAV.

Notes on design and tradeoffs:
 - This is a CPU-friendly high-quality approach but not a full physical string+hammer finite element model.
 - Parameters (partials, modal table) are tuned to produce a believable piano tone; tweak for taste.
 - For polyphony, mix samples produced for each active note (watch clipping).

Author: ChatGPT (pure JS)
*/
export default class PianoSynthesizer extends ToneSynthesizer {
    attack = 0.0007;
    release = 0.01;
    synth(samples, pitch, velocity, duration) {
        const { gain, sampleRate } = this;
        const f0 = this.tuning * Math.pow(2, (pitch - 69) / 12);
        const length = samples.length;
        const numSamples = Math.min(length, Math.floor((duration ??= (length / sampleRate)) * sampleRate));
        const tmpSamples = new Float64Array(numSamples);
        // Primary string partials parameters
        // Number of harmonic partials useful depends on note frequency; more for low notes
        const basePartials = Math.min(60, Math.max(10, Math.floor(16000 / f0)));
        // Inharmonicity coefficient b -- piano strings have small positive inharmonicity, larger for shorter strings
        // crude model: higher for higher notes (shorter string) and depends on stiffness
        const b = 0.00045 * Math.pow(440 / f0, 0.3); // tuneable
        // Hammer excitation envelope (very fast attack, short high-frequency content)
        const hammerAttack = this.attack; // seconds
        const hammerRelease = this.release; // seconds
        // Two-string chorus: emulate duplex tuning by rendering two slightly detuned string sets
        const voices = 2;
        const detuneCents = [0, 1.8]; // second string detuned slightly (cents)
        const stringBalance = [0.62, 0.38];
        // Precompute random phases for partials and voices
        const rand = (seed) => {
            // simple lcg
            let s = seed | 0;
            return () => {
                s = (1664525 * s + 1013904223) | 0;
                return ((s >>> 0) / 4294967295);
            };
        };
        const rng = rand((pitch << 8) ^ Math.floor((velocity ??= 80) * 1000));
        // For efficiency: generate partial contributions per voice
        for (let v = 0; v < voices; v++) {
            const detCents = detuneCents[v];
            const detuneRatio = Math.pow(2, detCents / 1200);
            const voiceGain = stringBalance[v];
            // sum partials into a buffer and add to out
            // We'll produce each partial as a damped sinusoid with amplitude modulated by hammer envelope
            for (let k = 1; k <= basePartials; k++) {
                const harmonicFreq = k * f0 * Math.sqrt(1 + b * k * k); // inharmonicity model
                const freq = harmonicFreq * detuneRatio;
                if (freq > sampleRate * 0.5)
                    break; // nyquist
                // amplitude scaling
                const spectral = (1.0 / k) * (0.9 + 0.5 * Math.sin(k * 0.4)); // Partial amplitude envelope (spectrum shape) - approximates a piano spectral envelope
                // velocity affects initial amplitude approx linearly but with soft knee
                const amp = spectral * (0.2 + 0.8 * velocity) * voiceGain;
                // partial decay
                const decay = Math.max(0.08, 3.2 / (0.7 + 0.12 * k)); // Damping: higher partials decay faster. low partials sustain.
                // random initial phase
                const phase = rng() * Math.PI * 2;
                // quick early brightness envelope from hammer (attack transient) modeled by multiplying
                // a short raised-cosine / exponential that favors high partials
                const hfBoost = 1 + 3.0 * Math.exp(-k / 6.5) * Math.min(1, velocity * 1.2);
                // add damped sinusoid into output buffer
                const omega = 2 * Math.PI * freq / sampleRate;
                // per-partial initial amplitude scaled by hfBoost
                const A = amp * hfBoost;
                // phase accumulator
                let ph = phase;
                for (let n = 0; n < numSamples; n++) {
                    // hammer envelope (fast attack) applied at sample-level: we use a simple exponential approach to avoid lookup
                    // t in seconds
                    const t = n / sampleRate;
                    // hammer envelope: very fast attack, short release
                    let hammerEnv = 1.0;
                    if (t < hammerAttack) {
                        // ramp up quickly
                        hammerEnv = (t / hammerAttack);
                    }
                    else {
                        // exponential tail
                        hammerEnv = Math.exp(-(t - hammerAttack) / hammerRelease);
                    }
                    // per-partial amplitude decay
                    const partialEnv = Math.exp(-t / decay);
                    const sample = A * partialEnv * hammerEnv * Math.sin(ph);
                    tmpSamples[n] += sample;
                    ph += omega;
                    // keep ph bounded
                    if (ph > 1e9)
                        ph -= 1e9;
                }
            }
        }
        // Key click / hammer noise: broadband filtered noise burst at attack
        const clickLength = Math.min(numSamples, Math.floor(0.008 * sampleRate));
        for (let n = 0; n < clickLength; n++) {
            // pinkish-ish noise: sum of a couple of filtered white noises
            tmpSamples[n] += ((rng() - 0.5) * (rng() - 0.5) * 2) *
                Math.exp(-n / (0.002 * sampleRate)) * // simple decay
                (0.5 + 0.5 * velocity);
        }
        // excite soundboard modes by convolving a short window of output energy into modal generators
        // We'll compute modal responses and add them
        // typical piano soundboard modes: many around 100-5000 Hz. We'll define maybe 12-18 modes
        const modeFrequencies = [110, 160, 210, 260, 320, 420, 520, 640, 820, 1020, 1350, 1700, 2200, 3000];
        for (let i = 0; i < 14; i++) {
            const f = modeFrequencies[i] * (1 + (rng() - 0.5) * 0.02);
            const decay = 0.6 + rng() * 2.2; // seconds
            const amp = 0.003 + 0.02 * Math.exp(-i / 3); // global scaling
            const phase = rng() * Math.PI * 2;
            // estimate excitation amplitude by measuring spectral energy around the mode frequency in the first 0.05s
            const energyWindow = Math.min(numSamples, Math.floor(0.05 * sampleRate));
            let energy = 0;
            // crude energy measure: sum abs of time domain early segment (simple)
            for (let n = 0; n < energyWindow; n++)
                energy += Math.abs(tmpSamples[n]);
            energy /= energyWindow;
            const modeAmp = amp * Math.sqrt(energy) * (0.8 + 0.6 * velocity);
            if (modeAmp < 1e-7)
                continue;
            const omega = 2 * Math.PI * f / sampleRate;
            for (let n = 0; n < numSamples; n++)
                tmpSamples[n] += modeAmp * Math.exp(-n / (decay * sampleRate)) * Math.sin(omega * n + phase);
        }
        // final air/room lowpass (less harsh) and gentle normalization
        const lp = new OnePoleLP(sampleRate, 12000); // gentle rolloff
        for (let n = 0; n < numSamples; n++) {
            tmpSamples[n] = lp.process(tmpSamples[n]);
            // apply simple exponential decay envelope for sustain -> release across duration
            // allow the total note length to include natural decay; for realism we'll multiply by an overall envelope
            // envelope: attack ~1-8ms (already in hammer), sustain is natural, we apply small fade at end
            const fadeStart = Math.max(0, numSamples - Math.floor(0.06 * sampleRate));
            if (n >= fadeStart) {
                const fadeT = (n - fadeStart) / (numSamples - fadeStart);
                tmpSamples[n] *= (1 - 0.6 * fadeT);
            }
        }
        for (let n = 0; n < numSamples; n++)
            samples[n] += 0.02 * gain * tmpSamples[n];
        return samples;
    }
}
