import NettleWeb from "@nettleweb/core";
import samples2wav from "./wav/samples2wav.js";
import wav2samples from "./wav/wav2samples.js";
import audio2midi from "./transform/audio2midi.js";
import seq2midi from "./midi/seq2midi.js";
import midi2seq from "./midi/midi2seq.js";
import resample from "./wav/resample.js";
import midi2audio from "./transform/midi2audio.js";
import normalize from "./wav/normalize.js";
import NoiseSynthesizer from "./synth/NoiseSynthesizer.js";
import PinkNoiseSynthesizer from "./synth/PinkNoiseSynthesizer.js";
import WhiteNoiseSynthesizer from "./synth/WhiteNoiseSynthesizer.js";
import BrownNoiseSynthesizer from "./synth/BrownNoiseSynthesizer.js";
import ToneSynthesizer from "./synth/ToneSynthesizer.js";
import SineSynthesizer from "./synth/SineSynthesizer.js";
import SawtoothSynthesizer from "./synth/SawtoothSynthesizer.js";
import TriangleSynthesizer from "./synth/TriangleSynthesizer.js";
import SquareSynthesizer from "./synth/SquareSynthesizer.js";
import PianoSynthesizer from "./synth/PianoSynthesizer.js";
const module = {
    midi2seq: midi2seq,
    seq2midi: seq2midi,
    resample: resample,
    normalize: normalize,
    audio2midi: audio2midi,
    midi2audio: midi2audio,
    samples2wav: samples2wav,
    wav2samples: wav2samples,
    ToneSynthesizer: ToneSynthesizer,
    SineSynthesizer: SineSynthesizer,
    SquareSynthesizer: SquareSynthesizer,
    SawtoothSynthesizer: SawtoothSynthesizer,
    TriangleSynthesizer: TriangleSynthesizer,
    PianoSynthesizer: PianoSynthesizer,
    NoiseSynthesizer: NoiseSynthesizer,
    PinkNoiseSynthesizer: PinkNoiseSynthesizer,
    WhiteNoiseSynthesizer: WhiteNoiseSynthesizer,
    BrownNoiseSynthesizer: BrownNoiseSynthesizer
};
NettleWeb.loadModule("audio", { Audio: module });
const define = Object.defineProperty.bind(Object, module);
const desc = {
    writable: false,
    enumerable: false,
    configurable: false
};
desc.value = module;
define("default", desc);
desc.value = true;
define("__esModule", desc);
export default Object.freeze(Object.setPrototypeOf(module, null));
