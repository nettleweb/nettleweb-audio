import NettleWeb from "@nettleweb/core";
import samples2wav from "./wav/samples2wav.ts";
import wav2samples from "./wav/wav2samples.ts";
import Audio2MIDI from "./transform/Audio2MIDI.ts";
import resample from "./wav/resample.ts";
import normalize from "./wav/normalize.ts";
import NoiseSynthesizer from "./synth/noise/NoiseSynthesizer.ts";
import PinkNoiseSynthesizer from "./synth/noise/PinkNoiseSynthesizer.ts";
import WhiteNoiseSynthesizer from "./synth/noise/WhiteNoiseSynthesizer.ts";
import BrownNoiseSynthesizer from "./synth/noise/BrownNoiseSynthesizer.ts";
import ToneSynthesizer from "./synth/tone/ToneSynthesizer.ts";
import SineSynthesizer from "./synth/tone/SineSynthesizer.ts";
import SawtoothSynthesizer from "./synth/tone/SawtoothSynthesizer.ts";
import TriangleSynthesizer from "./synth/tone/TriangleSynthesizer.ts";
import SquareSynthesizer from "./synth/tone/SquareSynthesizer.ts";
import PianoSynthesizer from "./synth/tone/PianoSynthesizer.ts";
import { defineProperties, freeze, symToString } from "@nettleweb/core/intrinsics";
import midi2events from "./midi/midi2events.ts";
import events2midi from "./midi/events2midi.ts";
import BlueNoiseSynthesizer from "./synth/noise/BlueNoiseSynthesizer.ts";
import FuzzNoiseSynthesizer from "./synth/noise/FuzzNoiseSynthesizer.ts";
import GaussianWhiteNoiseSynthesizer from "./synth/noise/GaussianWhiteNoiseSynthesizer.ts";

const module: _NullProto<typeof NettleWeb.Audio> = {
	__proto__: null,
	resample: resample,
	normalize: normalize,
	Audio2MIDI: Audio2MIDI,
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
