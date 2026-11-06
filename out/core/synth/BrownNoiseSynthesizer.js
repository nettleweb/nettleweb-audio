import NoiseSynthesizer from "./NoiseSynthesizer.js";
export default class BrownNoiseSynthesizer extends NoiseSynthesizer {
    #sample = 0;
    synth(samples) {
        const { gain, random } = this;
        const length = samples.length;
        let sample = this.#sample;
        for (let i = 0; i < length; i++) {
            sample += (random.rand() * 2 - 1) * 0.05;
            if (sample > 1.0)
                sample = 1.0;
            else if (sample < -1.0)
                sample = -1.0;
            samples[i] += gain * sample;
        }
        this.#sample = sample;
        return samples;
    }
    reset() {
        this.#sample = 0;
    }
}
