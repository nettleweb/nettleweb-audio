import NettleWeb from "@nettleweb/core";
import samples2wav from "./wav/samples2wav.js";
import wav2samples from "./wav/wav2samples.js";
import audio2midi from "./transform/audio2midi.js";
import seq2midi from "./midi/seq2midi.js";
import midi2seq from "./midi/midi2seq.js";
import resample from "./wav/resample.js";
import midi2audio from "./transform/midi2audio.js";
import normalize from "./wav/normalize.js";

const module: typeof NettleWeb.Audio = {
	midi2seq: midi2seq,
	seq2midi: seq2midi,
	resample: resample,
	normalize: normalize,
	audio2midi: audio2midi,
	midi2audio: midi2audio,
	samples2wav: samples2wav,
	wav2samples: wav2samples
};

NettleWeb.loadModule("audio", { Audio: module });

export default module;