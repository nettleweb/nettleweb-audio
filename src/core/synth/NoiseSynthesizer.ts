import NettleWeb from "@nettleweb/core";

const dummyRandom = new NettleWeb.Random();
dummyRandom.rand = Math.random;

export default class NoiseSynthesizer extends NettleWeb.Null implements nwa.NoiseSynthesizer {
	gain: number = 0.8;
	random: NettleWeb.Random = dummyRandom;

	synth<T extends nwa.Samples>(samples: T): T {
		const { gain, random } = this;
		const length = samples.length;

		for (let i = 0; i < length; i++)
			samples[i] += gain * (random.rand() * 2 - 1);

		return samples;
	}

	reset() {
	}
}
