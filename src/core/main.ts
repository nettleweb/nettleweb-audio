import NettleWeb from "@nettleweb/core";
import samples2wav from "./wav/samples2wav.js";
import wav2samples from "./wav/wav2samples.js";
import audio2midi from "./transform/audio2midi.js";
import seq2midi from "./midi/seq2midi.js";
import midi2seq from "./midi/midi2seq.js";
import resample from "./wav/resample.js";
import midi2audio from "./transform/midi2audio.js";
import normalize from "./wav/normalize.js";
import NoiseSynthesizer from "./synth/noise/NoiseSynthesizer.js";
import PinkNoiseSynthesizer from "./synth/noise/PinkNoiseSynthesizer.js";
import WhiteNoiseSynthesizer from "./synth/noise/WhiteNoiseSynthesizer.js";
import BrownNoiseSynthesizer from "./synth/noise/BrownNoiseSynthesizer.js";
import ToneSynthesizer from "./synth/tone/ToneSynthesizer.js";
import SineSynthesizer from "./synth/tone/SineSynthesizer.js";
import SawtoothSynthesizer from "./synth/tone/SawtoothSynthesizer.js";
import TriangleSynthesizer from "./synth/tone/TriangleSynthesizer.js";
import SquareSynthesizer from "./synth/tone/SquareSynthesizer.js";
import PianoSynthesizer from "./synth/tone/PianoSynthesizer.js";
import { defineProperties, freeze, symToString } from "@nettleweb/core/intrinsics";
import midi2events from "./midi/midi2events.js";
import events2midi from "./midi/events2midi.js";
import BlueNoiseSynthesizer from "./synth/noise/BlueNoiseSynthesizer.ts";
import FuzzNoiseSynthesizer from "./synth/noise/FuzzNoiseSynthesizer.ts";
import GaussianWhiteNoiseSynthesizer from "./synth/noise/GaussianWhiteNoiseSynthesizer.ts";

const module: _NullProto<typeof NettleWeb.Audio> = {
	__proto__: null,
	midi2seq: midi2seq,
	seq2midi: seq2midi,
	resample: resample,
	normalize: normalize,
	audio2midi: audio2midi,
	midi2audio: midi2audio,
	midi2events: midi2events,
	events2midi: events2midi,
	samples2wav: samples2wav,
	wav2samples: wav2samples,
	ToneSynthesizer: ToneSynthesizer,
	SineSynthesizer: SineSynthesizer,
	SquareSynthesizer: SquareSynthesizer,
	SawtoothSynthesizer: SawtoothSynthesizer,
	TriangleSynthesizer: TriangleSynthesizer,
	PianoSynthesizer: PianoSynthesizer,
	NoiseSynthesizer: NoiseSynthesizer,
	FuzzNoiseSynthesizer: FuzzNoiseSynthesizer,
	BlueNoiseSynthesizer: BlueNoiseSynthesizer,
	PinkNoiseSynthesizer: PinkNoiseSynthesizer,
	WhiteNoiseSynthesizer: WhiteNoiseSynthesizer,
	BrownNoiseSynthesizer: BrownNoiseSynthesizer,
	GaussianWhiteNoiseSynthesizer: GaussianWhiteNoiseSynthesizer
};

NettleWeb.loadModule("audio", {
	"Audio": defineProperties(module, {
		"default": { value: module },
		"__esModule": { value: true },
		[symToString]: { value: "Audio" }
	})
});

export default freeze(module);
