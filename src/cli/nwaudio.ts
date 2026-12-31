import audio2midi from "./audio2midi.ts";
import { invalidOpt, println, version } from "./clinit.ts";
import midi2audio from "./midi2audio.ts";
import normalize from "./normalize.ts";
import resample from "./resample.ts";

async function showUsage() {
	await version();
	await println(`
Usage:
nwaudio [OPTION...] <COMMAND> [ARGUMENTS...]
nwaudio [OPTION...]

Commands:
	resample		Resample a WAV audio file with the given parameters.
	normalize		Normalize a WAV audio file to a peak amplitude.
	audio2midi		Convert a WAV audio file into a MIDI file.
	midi2audio		Convert a MIDI file into a WAV audio file.

Options:
	--help			Show this help message and exit.
	--version		Show version information and exit.`);
}

export async function subcmd(cmd: string, args: string[]): Promise<number> {
	switch (cmd) {
		case "nwaudio":
			return await nwaudio("nwaudio", args);
		case "resample":
			return await resample("resample", args);
		case "normalize":
			return await normalize("normalize", args);
		case "audio2midi":
			return await audio2midi("audio2midi", args);
		case "midi2audio":
			return await midi2audio("midi2audio", args);
		default:
			await println("Command not found", cmd, true);
			return 1;
	}
}

export default async function nwaudio(cmd: string, args: string[]): Promise<number> {
	while (true) {
		const arg = args.shift();
		if (arg == null)
			break;

		if (arg[0] === "-") {
			const op = arg[1] === "-" ? arg.slice(2) : arg.slice(1);
			switch (op) {
				case "help":
					await showUsage();
					return 0;
				case "version":
					await version();
					return 0;
				default:
					return await invalidOpt(cmd, op);
			}
		} else return await subcmd(arg, args);
	}

	await showUsage();
	return 0;
}
