import ToneSynthesizer from "./ToneSynthesizer.js";

export default class SawtoothSynthesizer extends ToneSynthesizer implements nwa.SawtoothSynthesizer {
	__waveform(phase: number): number {
		return 2 * (phase % 1) - 1;
	}
}
