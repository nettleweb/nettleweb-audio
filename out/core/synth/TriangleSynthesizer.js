import ToneSynthesizer from "./ToneSynthesizer.js";
export default class TriangleSynthesizer extends ToneSynthesizer {
    __waveform(phase) {
        return 1 - 4 * Math.abs((phase % 1) - 0.5);
    }
}
