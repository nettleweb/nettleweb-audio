import nwa from "@nettleweb/audio";
import { checkReadInputFile, checkWriteOutputFile, fallbackOutputFile, invalidArgs, invalidOpt, println, version } from "./clinit.js";

const enum Parse {
	None,
	tuning,
	numBins,
	hopSize,
	frameSize,
	minFrequency,
	binsPerOctave,
	magnitudeThreshold
}

export default async function audio2midi(cmd: string, args: string[]): Promise<number> {
	let parse: Parse = Parse.None;
	let input: string = "";
	let output: string = "";

	let tuning: number | nul;
	let numBins: number | nul;
	let hopSize: number | nul;
	let frameSize: number | nul;
	let minFrequency: number | nul;
	let binsPerOctave: number | nul;
	let magnitudeThreshold: number | nul;

	for (const arg of args) {
		if (arg[0] === "-") {
			const op = arg[1] === "-" ? arg.slice(2) : arg.slice(1);
			switch (op) {
				case "help":
					await version();
					await println(`
Usage:
	audio2midi [OPTION...] <input-file> <output-file>

Options:
	--tuning
	--num-bins
	--hop-size
	--frame-size
	--min-frequency
	--bins-per-octave
	--magnitude-threshold

	--help		Show this help message and exit.
	--version	Show version information and exit.`);
					return 0;
				case "version":
					await version();
					return 0;
				case "tuning":
					parse = Parse.tuning;
					break;
				case "num-bins":
					parse = Parse.numBins;
					break;
				case "hop-size":
					parse = Parse.hopSize;
					break;
				case "frame-size":
					parse = Parse.frameSize;
					break;
				case "min-frequency":
					parse = Parse.minFrequency;
					break;
				case "bins-per-octave":
					parse = Parse.binsPerOctave;
					break;
				case "magnitude-threshold":
					parse = Parse.magnitudeThreshold;
					break;
				default:
					return await invalidOpt(cmd, op);
			}
		} else {
			switch (parse) {
				case Parse.tuning:
					tuning = parseFloat(arg);
					parse = Parse.None;
					break;
				case Parse.numBins:
					numBins = parseInt(arg, 10);
					parse = Parse.None;
					break;
				case Parse.hopSize:
					hopSize = parseInt(arg, 10);
					parse = Parse.None;
					break;
				case Parse.frameSize:
					frameSize = parseInt(arg, 10);
					parse = Parse.None;
					break;
				case Parse.minFrequency:
					minFrequency = parseFloat(arg);
					parse = Parse.None;
					break;
				case Parse.binsPerOctave:
					binsPerOctave = parseInt(arg, 10);
					parse = Parse.None;
					break;
				case Parse.magnitudeThreshold:
					magnitudeThreshold = parseFloat(arg);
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

	const converter = new nwa.Audio2MIDI();
	if (tuning != null)
		converter.tuning = tuning;
	if (numBins != null)
		converter.numBins = numBins;
	if (hopSize != null)
		converter.hopSize = hopSize;
	if (frameSize != null)
		converter.frameSize = frameSize;
	if (minFrequency != null)
		converter.minFrequency = minFrequency;
	if (binsPerOctave != null)
		converter.binsPerOctave = binsPerOctave;
	if (magnitudeThreshold != null)
		converter.magnitudeThreshold = magnitudeThreshold;

	const buffer = await checkReadInputFile(input, cmd);
	if (buffer == null)
		return 1;

	const samples = nwa.wav2samples(buffer);
	nwa.normalize(samples.samples, { maxAmplitude: 1.0 });

	return (await checkWriteOutputFile(output || fallbackOutputFile("mid"), cmd, nwa.events2midi(converter.convert(samples)))) ? 0 : 1;
}
