import ToneSynthesizer from "./ToneSynthesizer.ts";

export default class SawtoothSynthesizer extends ToneSynthesizer implements nwa.SawtoothSynthesizer {
	override _waveform(phase: number): number {
		return 2 * (phase % 1) - 1;
	}
}
