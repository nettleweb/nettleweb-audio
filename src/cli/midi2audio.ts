import nwa from "@nettleweb/audio";
import { checkReadInputFile, checkWriteOutputFile, fallbackOutputFile, invalidArgs, invalidOpt, println, version } from "./clinit.js";

const enum Parse {
	None,
	gain,
	tone,
	tuning,
	attack,
	release,
	normalize,
	wavFormat,
	sampleRate
}

export default async function midi2audio(cmd: string, args: string[]): Promise<number> {
	let parse: Parse = 0;
	let input: string = "";
	let output: string = "";

	let gain: number | nul;
	let tone: string | nul;
	let tuning: number | nul;
	let attack: number | nul;
	let release: number | nul;
	let normalize: number | nul;
	let wavFormat: string | nul;
	let sampleRate: number | nul;

	for (const arg of args) {
		if (arg[0] === "-") {
			const op = arg[1] === "-" ? arg.slice(2) : arg.slice(1);
			switch (op) {
				case "help":
					await version();
					await println(`
Usage:
	midi2audio [OPTION...] <input-file> <output-file>

Options:
	--gain				The base gain for each note in the MIDI file. (Default: 0.08)
	--tone				The tone used for synthesize the audio. (Default: sine)
	--tuning			The tuning frequency, in hertz, of the A4 note. (Default: 440.0)
	--attack			The attack time, in seconds for each note (Default: 0.001)
	--release			The release time, in seconds for each note. (Default: 0.003)
	--normalize			Normalize the output audio to the given peak amplitude. (Default: 0.8)
	--wav-format		Specify the sampling format for the WAV output. (Default: float32)
	--sample-rate		The sample rate for the output audio file. (Default: 48000)

	--help		Show this help message and exit.
	--version	Show version information and exit.`);
					return 0;
				case "version":
					await version();
					return 0;
				case "gain":
					parse = Parse.gain;
					break;
				case "tone":
					parse = Parse.tone;
					break;
				case "tuning":
					parse = Parse.tuning;
					break;
				case "attack":
					parse = Parse.attack;
					break;
				case "release":
					parse = Parse.release;
					break;
				case "normalize":
					parse = Parse.normalize;
					break;
				case "wav-format":
					parse = Parse.wavFormat;
					break;
				case "sample-rate":
					parse = Parse.sampleRate;
					break;
				default:
					return await invalidOpt(cmd, op);
			}
		} else {
			switch (parse) {
				case Parse.gain:
					gain = parseFloat(arg);
					parse = Parse.None;
					break;
				case Parse.tone:
					tone = arg;
					parse = Parse.None;
					break;
				case Parse.tuning:
					tuning = parseFloat(arg);
					parse = Parse.None;
					break;
				case Parse.attack:
					attack = parseFloat(arg);
					parse = Parse.None;
					break;
				case Parse.release:
					release = parseFloat(arg);
					parse = Parse.None;
					break;
				case Parse.normalize:
					normalize = parseFloat(arg);
					parse = Parse.None;
					break;
				case Parse.wavFormat:
					wavFormat = arg;
					parse = Parse.None;
					break;
				case Parse.sampleRate:
					sampleRate = parseInt(arg, 10);
					parse = Parse.None;
					break;
				default:
					if (input === "")
						input = arg;
					else if (output === "")
						output = arg;
					else
						return await invalidArgs(cmd);

					break;
			}
		}
	}

	let synth: nwa.ToneSynthesizer;
	let audioFormat: number;
	let bitsPerSample: number;

	switch (tone ||= "sine") {
		case "sine":
			synth = new nwa.SineSynthesizer();
			break;
		case "square":
			synth = new nwa.SquareSynthesizer();
			break;
		case "sawtooth":
			synth = new nwa.SawtoothSynthesizer();
			break;
		case "triangle":
			synth = new nwa.TriangleSynthesizer();
			break;
		case "piano":
			synth = new nwa.PianoSynthesizer();
			break;
		default:
			await println("Unsupported tone: " + tone);
			return 1;
	}

	switch (wavFormat ||= "float32") {
		case "pcm8":
			bitsPerSample = 8;
			audioFormat = 1;
			break;
		case "pcm16":
			bitsPerSample = 16;
			audioFormat = 1;
			break;
		case "pcm24":
			bitsPerSample = 24;
			audioFormat = 1;
			break;
		case "pcm32":
			bitsPerSample = 32;
			audioFormat = 1;
			break;
		case "float32":
			bitsPerSample = 32;
			audioFormat = 3;
			break;
		case "float64":
			bitsPerSample = 64;
			audioFormat = 3;
			break;
		default:
			await println("Unsupport WAV format: " + wavFormat);
			return 1;
	}

	if (gain != null)
		synth.gain = gain;
	if (tuning != null)
		synth.tuning = tuning;
	if (attack != null)
		synth.attack = attack;
	if (release != null)
		synth.release = release;
	if (sampleRate != null)
		synth.sampleRate = sampleRate;

	const buffer = await checkReadInputFile(input, cmd);
	if (buffer == null)
		return 1;

	const samples = nwa.midi2audio(nwa.midi2events(buffer), {
		synth: synth,
		progressCallback: (time) => {
			console.log("Processed (sec): " + time.toFixed(2));
		}
	});

	if (normalize != null)
		nwa.normalize(samples.samples, { maxAmplitude: normalize });

	return (await checkWriteOutputFile(output || fallbackOutputFile("wav"), cmd, nwa.samples2wav(samples, {
		audioFormat: audioFormat,
		bitsPerSample: bitsPerSample
	}))) ? 0 : 1;
}
