import NoiseSynthesizer from "./NoiseSynthesizer.js";

export default class BrownNoiseSynthesizer extends NoiseSynthesizer implements nwa.BrownNoiseSynthesizer {
	#sample: number = 0;

	synth<T extends nwa.Samples>(samples: T, override?: boolean | nul): T {
		const length = samples.length;
		const rand = this.random;
		const amp = this.amplitude;

		let sample = this.#sample;

		for (let i = 0; i < length; i++) {
			sample += (rand.rand() * 2 - 1) * 0.05;
			if (sample > 1.0)
				sample = 1.0;
			else if (sample < -1.0)
				sample = -1.0;

			const s = amp * sample;
			if (override)
				samples[i] = s;
			else
				samples[i] += s;
		}

		this.#sample = sample;

		return samples;
	}

	reset() {
		this.#sample = 0;
	}
}
