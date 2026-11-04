import ToneSynthesizer from "./ToneSynthesizer.js";
export default class SquareSynthesizer extends ToneSynthesizer {
    __waveform(phase) {
        return (phase % 1) < 0.5 ? 1 : -1;
    }
}
