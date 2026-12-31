import nwa from "@nettleweb/audio";
import { checkReadInputFile, checkWriteOutputFile, fallbackOutputFile, invalidArgs, invalidOpt, println, version } from "./clinit.js";

const enum Parse {
	None,
	tuning
}

export default async function audio2midi(cmd: string, args: string[]): Promise<number> {
	let parse: Parse = Parse.None;
	let input: string = "";
	let output: string = "";

	let tuning: number | nul;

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

	--help		Show this help message and exit.
	--version	Show version information and exit.`);
					return 0;
				case "version":
					await version();
					return 0;
				case "tuning":
					parse = Parse.tuning;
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

	const buffer = await checkReadInputFile(input, cmd);
	if (buffer == null)
		return 1;

	const samples = nwa.wav2samples(buffer);
	nwa.normalize(samples.samples, { maxAmplitude: 1.0 });

	return (await checkWriteOutputFile(output || fallbackOutputFile("mid"), cmd, nwa.events2midi(converter.convert(samples)))) ? 0 : 1;
}
