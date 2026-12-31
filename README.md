# NettleWeb Audio
A simple, lightweight raw audio and MIDI processing library written in pure JavaScript.

## Features
 - WAV and MIDI encoding/decoding
 - Conversion between WAV and MIDI
 - Raw audio resampling and normalizing
 - Tone and noise samples generation
 - Written from scratch, zero dependencies

## Install
```sh
npm install @nettleweb/audio@latest
```
Alternatively, you can install this package globally for the `nwaudio` CLI. See usage examples below for more details.

## Usage

### Converting MIDI to WAV
**API**:
```js
import fs from "fs";
import nwa from "@nettleweb/audio";

// decode midi file
const midi = nwa.midi2events(fs.readFileSync("input.mid"));

// initialize synthesizer
const synth = new nwa.PianoSynthesizer();

// optional settings
synth.gain = 0.1;
synth.tuning = 440;
synth.maxVoices = 64;

// render wav
const samples = synth.synth(midi);
fs.writeFileSync("output.wav", nwa.samples2wav(samples));
```
**CLI**:
```sh
nwaudio midi2audio --tone piano --gain 0.05 input.mid output.wav
```

### Converting WAV to MIDI
**API**:
```js
import fs from "fs";
import nwa from "@nettleweb/audio";

// decode wav file
const samples = nwa.wav2samples(fs.readFileSync("input.wav"));

// normalize samples peak to 1.0
nwa.normalize(samples, { maxAmplitude: 1.0 });

// initialize converter
const converter = new nwa.Audio2MIDI();

// convert to midi
const midi = converter.convert(samples);
fs.writeFileSync("output.mid", nwa.events2midi(midi));
```
**CLI**:
```sh
nwaudio audio2midi input.wav output.mid
```

## License
This repository is licensed under the [MITNC-1.1 License](https://git.unbioctium.com/mirror/mitnc). You are free to modify or redistribute this project under the terms stated in `LICENSE.md`.
