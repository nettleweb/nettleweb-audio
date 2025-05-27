export default function midi2audio(notes, options) {
    const gain = (options ||= {}).gain || 0.1;
    const tone = options.tone || "sine";
    const legato = options.legato ?? tone === "piano";
    const tuning = options.tunine || 440;
    const attack = options.attack || 0.01; // 10ms attack to prevent click at start
    const release = options.release || 0.02; // 20ms release to prevent click at end
    const sampleRate = options.sampleRate || 48000;
    // Calculate total duration needed
    let totalDuration = 0;
    for (const note of notes) {
        const endTime = note.startTime + note.duration;
        if (endTime > totalDuration)
            totalDuration = endTime;
    }
    // Create buffer to store samples
    const totalSamples = Math.ceil(totalDuration * sampleRate);
    const samples = new Array(totalSamples).fill(0);
    // Process each MIDI note
    for (const { pitch, velocity, startTime, duration } of notes) {
        // Convert MIDI pitch to frequency
        const frequency = tuning * Math.pow(2, (pitch - 69) / 12);
        // Convert velocity to amplitude (0-1)
        const velocityGain = velocity / 127;
        const velocityMultipler = Math.pow(10, velocityGain - 1);
        // Calculate sample positions
        const startSample = Math.floor(startTime * sampleRate);
        const noteSamples = Math.floor(duration * sampleRate);
        if (tone === "piano") {
            // Harmonic structure: { partial (n), amplitudeRatio, decayRateFactor }
            // DecayRateFactor: Higher values mean faster decay for that partial.
            // Amplitudes are relative and will be adjusted by velocity.
            const harmonics = [
                { mul: 1, amp: 1.00, decayF: 3.0 }, // Fundamental
                { mul: 2, amp: 0.60, decayF: 4.0 }, // Octave
                { mul: 3, amp: 0.30, decayF: 5.5 }, // Fifth
                { mul: 4, amp: 0.25, decayF: 7.0 }, // 2 Octaves (slightly boosted for brightness)
                { mul: 5, amp: 0.12, decayF: 9.0 }, // Major Third
                { mul: 6, amp: 0.10, decayF: 11.0 }, // Octave + Fifth
                { mul: 7, amp: 0.05, decayF: 13.0 }, // "Harmonic Seventh" (often weaker)
                { mul: 8, amp: 0.06, decayF: 15.0 } // 3 Octaves
            ];
            // ADSR parameters for a piano-like sound
            const decay = 0.5; // Decay to sustain level
            const sustain = 0.1; // Low sustain, as piano notes naturally decay
            const epsilon = 1e-6; // Small value to prevent division by zero or log(0)
            // Inharmonicity coefficient (can be dynamic based on pitch)
            // Lower notes (lower pitch value) might have slightly higher B
            const B = 0.0001 + 0.0010 * Math.pow(1 - (Math.min(pitch, 108) / 108), 2);
            // Realism Parameters
            const numStrings = (pitch < 30) ? 1 : (pitch > 84 ? 3 : 2); // Fewer strings for low bass, more for high notes
            const detuneCents = 2.5; // Max detuning between strings in cents
            // precalculated constants
            const effectiveAttack = velocityGain > 0.7 ? attack * (1.0 - (velocityGain - 0.7) * 0.4) : attack; // Faster attack for high velocity
            const numSamples = legato ? Math.floor((duration + release) * sampleRate) : noteSamples;
            const activeTime = legato ? duration : duration - release;
            const decayTime = effectiveAttack + decay;
            const k_release = -Math.log(epsilon) / release; // Rate to decay to near-zero
            const k_attack = -Math.log(epsilon) / effectiveAttack; // Rate to reach ~1.0
            const k_decay = -Math.log(Math.max(epsilon, sustain)) / decay; // Rate to reach sustain from 1.0
            // Hammer Strike Noise Constants
            const hammerGain = 0.03 * Math.pow(velocityGain, 0.7); // Louder and brighter (higher cutoff) hammer strike for higher velocity
            const hammerAlpha = Math.max(0.05, Math.min(0.95, (0.2 + 0.7 * Math.pow(velocityGain, 1.5)) ** 2)); // More sensitive cutoff adjust
            const hammerNoiseDuration = Math.floor(sampleRate * 0.015); // ~15ms
            let lastHammerOut = 0;
            // Key-Off Noise Constants
            const keyOffGain = 0.008 * Math.sqrt(velocityGain); // Quieter than hammer
            const keyOffAlpha = Math.max(0.05, Math.min(0.95, (0.15 + 0.3 * velocityGain) ** 2)); // Lower cutoff than hammer
            const keyOffNoiseDuration = Math.floor(sampleRate * 0.025); // ~25ms
            let lastKeyOffOut = 0;
            for (let s = 0; s < numStrings; s++) {
                let currentStringFrequency = frequency;
                if (numStrings > 1) {
                    // Apply detuning - distribute strings around the base frequency
                    currentStringFrequency *= Math.pow(2, ((s - (numStrings - 1) / 2.0) * detuneCents) / 1200.0);
                }
                for (let i = 0; i < numSamples; i++) {
                    const time = i / sampleRate; // Time within this note's own lifecycle
                    let sample = 0;
                    // Calculate base waveform (sum of harmonics)
                    for (const { mul, amp, decayF } of harmonics) {
                        // Calculate inharmonic frequency for the nth partial
                        const f_n = mul * currentStringFrequency * Math.sqrt(1 + B * mul * mul);
                        // Velocity affecting timbre: boost higher harmonics' amplitude
                        // Use base amplitude from BASE_HARMONICS
                        let effectiveHarmonicAmp = amp;
                        if (mul > 1) {
                            // More boost for higher partials, scaled by velocity (non-linear)
                            effectiveHarmonicAmp *= (1 + (Math.pow(velocityGain, 0.8) * (mul / 8) * 1.0));
                            effectiveHarmonicAmp = Math.min(effectiveHarmonicAmp, amp * 2.5); // Cap boost
                        }
                        // Calculate amplitude decay for this harmonic over time
                        const harmonicAmplitude = effectiveHarmonicAmp * Math.exp(-decayF * time);
                        // Optimization: skip calculation if amplitude is negligible
                        // if (harmonicAmplitude < 1e-5 && time > 0.1)
                        // 	continue;
                        sample += harmonicAmplitude * Math.sin(2 * Math.PI * f_n * time);
                    }
                    // ADSR envelope value for the current time in the note's cycle
                    let adsrEnvelope = 0;
                    if (time >= activeTime) { // Release phase (after key is released)
                        const timeInRelease = time - activeTime;
                        // Calculate amplitude at the start of release
                        let amplitudeAtReleaseStart = sustain;
                        if (activeTime < effectiveAttack) // Released during attack
                            // amplitudeAtReleaseStart = (effectiveAttack > 0) ? (activeTime / effectiveAttack) : 1.0; // LINEAR VERSION
                            amplitudeAtReleaseStart = 1.0 - Math.exp(-k_attack * activeTime);
                        else if (activeTime < decayTime) // Released during decay
                            // amplitudeAtReleaseStart = (decay > 0) ? (1.0 - (1.0 - sustain) * ((activeTime - effectiveAttack) / decay)) : sustain; // LINEAR VERSION
                            amplitudeAtReleaseStart = sustain + (1.0 - sustain) * Math.exp(-k_decay * (activeTime - effectiveAttack));
                        // adsrEnvelope = (release > 0) ? (amplitudeAtReleaseStart * (1.0 - timeInRelease / release)) : 0.0; // LINEAR
                        adsrEnvelope = amplitudeAtReleaseStart * Math.exp(-k_release * timeInRelease);
                    }
                    else if (time < effectiveAttack) // Attack phase
                        // adsrEnvelope = (effectiveAttack > 0) ? (time / effectiveAttack) : 1.0; // LINEAR VERSION
                        adsrEnvelope = 1.0 - Math.exp(-k_attack * time);
                    else if (time < decayTime) // Decay phase
                        //adsrEnvelope = (decay > 0) ? (1.0 - (1.0 - sustain) * ((time - effectiveAttack) / decay)) : sustain; // LINEAR VERSION
                        adsrEnvelope = sustain + (1.0 - sustain) * Math.exp(-k_decay * (time - effectiveAttack));
                    else // if (time < activeTime) // Sustain phase (while key is held)
                        adsrEnvelope = sustain;
                    adsrEnvelope = Math.max(0, Math.min(1, adsrEnvelope)); // Clamp final value
                    // 3. Apply ADSR envelope and velocity gain
                    sample *= adsrEnvelope * velocityMultipler;
                    if (s === 0) { // only injected once
                        // hammer strike noise generation
                        if (i < hammerNoiseDuration) {
                            // Apply a quick fade-in/fade-out envelope to the noise itself
                            const envelope = Math.sin(Math.PI * i / hammerNoiseDuration);
                            const white = Math.random() * 2 - 1;
                            // Apply filter: y[n] = alpha * x[n] + (1 - alpha) * y[n-1]
                            const filtered = hammerAlpha * white + (1 - hammerAlpha) * lastHammerOut;
                            lastHammerOut = filtered; // Store state for next sample
                            sample += filtered * hammerGain * envelope;
                        }
                        // key-off noise generation
                        if (time >= activeTime) {
                            const k = numSamples - i;
                            if (k < keyOffNoiseDuration) {
                                const envelope = Math.sin(Math.PI * k / keyOffNoiseDuration); // Fade in/out
                                const white = Math.random() * 2 - 1;
                                const filtered = keyOffAlpha * white + (1 - keyOffAlpha) * lastKeyOffOut;
                                lastKeyOffOut = filtered;
                                sample += filtered * keyOffGain * envelope;
                            }
                        }
                    }
                    const offset = startSample + i;
                    if (offset >= totalSamples)
                        samples[offset] ||= 0; // grow the array
                    samples[offset] += gain * sample;
                }
            }
        }
        else { // simpler and faster logic for other tones
            // Pre-calculate phase increment per sample
            const phaseIncrement = frequency / sampleRate;
            // Track phase for waveform generation
            let phase = 0;
            // Generate sine wave for this note
            for (let i = 0; i < noteSamples; i++) {
                // Calculate envelope
                const timeFromStart = i / sampleRate;
                const timeFromEnd = duration - timeFromStart;
                let envelope = 1;
                // Attack phase
                if (timeFromStart < attack)
                    envelope = timeFromStart / attack;
                // Release phase
                if (timeFromEnd < release)
                    envelope = Math.min(envelope, timeFromEnd / release);
                let sample;
                switch (tone) {
                    case "square":
                        sample = (phase % 1) < 0.5 ? 1 : -1;
                        break;
                    case "sawtooth":
                        sample = 2 * (phase % 1) - 1;
                        break;
                    case "triangle":
                        sample = 1 - 4 * Math.abs((phase % 1) - 0.5);
                        break;
                    default: // fallback sine
                        sample = Math.sin(2 * Math.PI * phase);
                        break;
                }
                const offset = startSample + i;
                if (offset >= totalSamples)
                    samples[offset] ||= 0; // grow the array
                samples[offset] += gain * velocityMultipler * sample * envelope;
                // Increment phase, keeping it in [0-1) range
                phase += phaseIncrement;
                phase %= 1; // Prevent precision loss with large i values
            }
        }
    }
    // Convert to regular array and return
    return {
        samples: samples,
        channels: 1,
        sampleRate: sampleRate,
        audioFormat: 3,
        bitsPerSample: 32
    };
}
