import ToneSynthesizer from "./ToneSynthesizer.ts";

export default class SquareSynthesizer extends ToneSynthesizer implements nwa.SquareSynthesizer {
	override _waveform(phase: number): number {
		return (phase % 1) < 0.5 ? 1 : -1;
	}
}
