import { abs, tanh } from "@nettleweb/core/intrinsics";
import NoiseSynthesizer from "./NoiseSynthesizer.ts";

export default class FuzzNoiseSynthesizer extends NoiseSynthesizer implements nwa.FuzzNoiseSynthesizer {
	drive: number = 10;
	threshold: number = 0.2;

	override synth<T extends nwa.Samples>(samples: T): T {
		const { gain, drive, random, threshold } = this;
		const length = samples.length;

		for (let i = 0; i < length; i++) {
			const white = random.rand() * 2 - 1;
			if (abs(white) >= threshold)
				samples[i] += gain * tanh(drive * white);
		}

		return samples;
	}
}
