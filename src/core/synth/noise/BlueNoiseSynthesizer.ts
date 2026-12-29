import NoiseSynthesizer from "./NoiseSynthesizer.ts";

export default class BlueNoiseSynthesizer extends NoiseSynthesizer implements nwa.BlueNoiseSynthesizer {
	#sample: number = 0;

	override synth<T extends nwa.Samples>(samples: T): T {
		const { gain, random } = this;
		const length = samples.length;
		let sample = this.#sample;

		for (let i = 0; i < length; i++) {
			const white = random.rand() * 2 - 1;
			samples[i] += gain * (white - sample) * 0.5;
			sample = white;
		}

		this.#sample = sample;
		return samples;
	}

	override reset() {
		this.#sample = 0;
	}
}
