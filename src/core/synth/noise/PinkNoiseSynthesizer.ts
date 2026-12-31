import NoiseSynthesizer from "./NoiseSynthesizer.ts";

export default class PinkNoiseSynthesizer extends NoiseSynthesizer implements nwa.PinkNoiseSynthesizer {
	#b0: number = 0;
	#b1: number = 0;
	#b2: number = 0;
	#b3: number = 0;
	#b4: number = 0;
	#b5: number = 0;
	#b6: number = 0;

	override synth<T extends nwa.Samples>(samples: T): T {
		const { gain, random } = this;
		const length = samples.length;

		let b0 = this.#b0;
		let b1 = this.#b1;
		let b2 = this.#b2;
		let b3 = this.#b3;
		let b4 = this.#b4;
		let b5 = this.#b5;
		let b6 = this.#b6;

		for (let i = 0; i < length; i++) {
			const white = random.rand() * 2 - 1;
			b0 = 0.99886 * b0 + white * 0.0555179;
			b1 = 0.99332 * b1 + white * 0.0750759;
			b2 = 0.96900 * b2 + white * 0.1538520;
			b3 = 0.86650 * b3 + white * 0.3104856;
			b4 = 0.55000 * b4 + white * 0.5329522;
			b5 = -0.7616 * b5 - white * 0.0168980;
			samples[i] += gain * (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
			b6 = white * 0.115926;
		}

		this.#b0 = b0;
		this.#b1 = b1;
		this.#b2 = b2;
		this.#b3 = b3;
		this.#b4 = b4;
		this.#b5 = b5;
		this.#b6 = b6;

		return samples;
	}

	override reset() {
		this.#b0 = this.#b1 = this.#b2 = this.#b3 = this.#b4 = this.#b5 = this.#b6 = 0;
	}
}
