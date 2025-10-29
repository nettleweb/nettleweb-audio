import ToneSynthesizer from "./ToneSynthesizer.js";

export default class SquareSynthesizer extends ToneSynthesizer implements nwa.SquareSynthesizer {
	__waveform(phase: number): number {
		return (phase % 1) < 0.5 ? 1 : -1;
	}
}
