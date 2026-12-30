# NettleWeb Audio
A simple, lightweight raw audio and MIDI processing library written in pure JavaScript.

## Features
 - WAV and MIDI encoding/decoding
 - Conversion between WAV and MIDI
 - Raw audio resampling and normalizing
 - Tone and noise samples generation
 - Written from scratch, zero dependencies

## Install
```
npm install @nettleweb/audio@latest
```
Alternatively, you can install this package globally for the `nwaudio` CLI. See usage examples below for more details.

## Usage
### Encode/Decode WAV and MIDI file
```js
import nwa from "@nettleweb/audio";

// decoding wav
const {
	samples, // float64array
	channels, // int
	sampleRate // int
} = nwa.wav2samples(wavBuffer);

// decoding midi
const notes = nwa.midi2seq(midiBuffer);

// encoding wav
const wavBuffer = nwa.samples2wav({
	samples: samples,
	channels: channels,
	sampleRate: sampleRate
});

// encoding midi
const midiBuffer = nwa.seq2midi(notes);
```

### Converting MIDI to WAV
**API**:
```js
import nwa from "@nettleweb/audio";

import nwa from "@nettleweb/audio";

const seq = nwa.midi2seq(midiBuffer);

const samples = nwa.midi2audio(seq, {
	synth: new nwa.SineSynthesizer()
});

const wavBuffer = nwa.samples2wav(samples);
```

**CLI**
```
nwaudio midi2audio input.mid output.wav
```

## License
This repository is licensed under the [MITNC-1.1 License](https://git.unbioctium.com/mirror/mitnc). You are free to modify or redistribute this project under the terms stated in `LICENSE.md`.
