import NettleWeb from "@nettleweb/core";

const dummyRandom = new NettleWeb.Random();
dummyRandom.rand = Math.random;

export default class NoiseSynthesizer extends NettleWeb.Null implements nwa.NoiseSynthesizer {
	random: NettleWeb.Random = dummyRandom;
	amplitude: number = 1.0;

	synth<T extends nwa.Samples>(samples: T, override?: boolean | nul): T {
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
