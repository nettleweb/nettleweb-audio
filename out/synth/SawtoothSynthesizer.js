import ToneSynthesizer from "./ToneSynthesizer.js";
export default class SawtoothSynthesizer extends ToneSynthesizer {
    __waveform(phase) {
        return 2 * (phase % 1) - 1;
    }
}
