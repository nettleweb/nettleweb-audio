import ToneSynthesizer from "./ToneSynthesizer.js";

export default class TriangleSynthesizer extends ToneSynthesizer implements nwa.TriangleSynthesizer {
	override _waveform(phase: number): number {
		return 1 - 4 * Math.abs((phase % 1) - 0.5);
	}
}
