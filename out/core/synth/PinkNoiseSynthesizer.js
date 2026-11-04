import NoiseSynthesizer from "./NoiseSynthesizer.js";
export default class PinkNoiseSynthesizer extends NoiseSynthesizer {
    #b0 = 0;
    #b1 = 0;
    #b2 = 0;
    synth(samples, override) {
        const length = samples.length;
        const rand = this.random;
        const amp = this.amplitude;
        let b0 = this.#b0;
        let b1 = this.#b1;
        let b2 = this.#b2;
        for (let i = 0; i < length; i++) {
            const white = rand.rand() * 2 - 1;
            b0 = 0.99886 * b0 + white * 0.0555179;
            b1 = 0.99332 * b1 + white * 0.0750854;
            b2 = 0.96900 * b2 + white * 0.1538520;
            const sample = amp * (b0 + b1 + b2 + white * 0.45) * 0.16;
            if (override)
                samples[i] = sample;
            else
                samples[i] += sample;
        }
        return samples;
    }
    reset() {
        this.#b0 = this.#b1 = this.#b2 = 0;
    }
}
