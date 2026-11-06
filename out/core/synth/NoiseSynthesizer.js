import NettleWeb from "@nettleweb/core";
const dummyRandom = new NettleWeb.Random();
dummyRandom.rand = Math.random;
export default class NoiseSynthesizer extends NettleWeb.Null {
    gain = 0.8;
    random = dummyRandom;
    synth(samples) {
        const { gain, random } = this;
        const length = samples.length;
        for (let i = 0; i < length; i++)
            samples[i] += gain * (random.rand() * 2 - 1);
        return samples;
    }
    reset() {
    }
}
