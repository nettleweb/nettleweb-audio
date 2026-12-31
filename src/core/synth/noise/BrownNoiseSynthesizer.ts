import NoiseSynthesizer from "./NoiseSynthesizer.ts";

export default class BrownNoiseSynthesizer extends NoiseSynthesizer implements nwa.BrownNoiseSynthesizer {
	#sample: number = 0;

	override synth<T extends nwa.Samples>(samples: T): T {
		const { gain, random } = this;
		const length = samples.length;
		let sample = this.#sample;

		for (let i = 0; i < length; i++) {
			sample = (sample + 0.02 * (random.rand() * 2 - 1)) / 1.02;
			samples[i] += gain * sample;
		}

		this.#sample = sample;
		return samples;
	}

	override reset() {
		this.#sample = 0;
	}
}
