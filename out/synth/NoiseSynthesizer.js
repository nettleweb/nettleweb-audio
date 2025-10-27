import NettleWeb from "@nettleweb/core";
const dummyRandom = new NettleWeb.Random();
dummyRandom.rand = Math.random;
export default class NoiseSynthesizer extends NettleWeb.Null {
    random = dummyRandom;
    amplitude = 1.0;
    synth(samples, override) {
        const length = samples.length;
        const rand = this.random;
        const amp = this.amplitude;
        for (let i = 0; i < length; i++) {
            const sample = amp * (rand.rand() * 2 - 1);
            if (override)
                samples[i] = sample;
            else
                samples[i] += sample;
        }
        return samples;
    }
    reset() {
    }
}
