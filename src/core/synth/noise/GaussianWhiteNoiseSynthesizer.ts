import { cos, log, PI, sin, sqrt } from "@nettleweb/core/intrinsics";
import NoiseSynthesizer from "./NoiseSynthesizer.ts";

export default class GaussianWhiteNoiseSynthesizer extends NoiseSynthesizer implements nwa.GaussianWhiteNoiseSynthesizer {
	override synth<T extends nwa.Samples>(samples: T): T {
		const { gain, random } = this;
		const length = samples.length;

		for (let i = 0; i < length - 1; i += 2) {
			const u1 = random.rand();
			const u2 = random.rand();
			const r = gain * sqrt(-2 * log(u1));
			const theta = 2 * PI * u2;

			samples[i] += r * cos(theta);
			samples[i + 1] += r * sin(theta);
		}

		return samples;
	}
}
