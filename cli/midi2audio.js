import nwa from "@nettleweb/audio";
import { checkInputFile, checkOutputFile, fallbackOutputFile, invalidArgs, invalidOpt, println, readFile, version, writeFile } from "./clinit.js";
export default async function midi2audio(cmd, args) {
    let parse = 0;
    let input = "";
    let output = "";
    let gain = 0.1;
    let tone = "sine";
    let tuning = 440;
    let attack = 0.01;
    let release = 0.02;
    let normalize = 0;
    let sampleRate = 48000;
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
	--gain				The base gain for each note in the MIDI file. (Default: 0.1)
	--tone				The tone used for synthesize the audio. (Default: sine)
	--tuning			The tuning frequency, in hertz, of the A4 note. (Default: 440.0)
	--attack			The attack time, in seconds for each note (Default: 0.01)
	--release			The release time, in seconds for each note. (Default: 0.02)
	--normalize			Normalize the output audio to a given peak amplitude.
	--sample-rate		The sample rate for the output audio file. (Default: 48000)

	--help		Show this help message and exit.
	--version	Show version information and exit.`);
                    return 0;
                case "version":
                    await version();
                    return 0;
                case "gain":
                    parse = 1;
                    break;
                case "tone":
                    parse = 2;
                    break;
                case "tuning":
                    parse = 3;
                    break;
                case "attack":
                    parse = 4;
                    break;
                case "release":
                    parse = 5;
                    break;
                case "normalize":
                    normalize = 0.8; // default when not value is set
                    parse = 7;
                    break;
                case "sample-rate":
                    parse = 6;
                    break;
                default:
                    return await invalidOpt(cmd, op);
            }
        }
        else {
            switch (parse) {
                case 1:
                    gain = Math.max(Math.min(parseFloat(arg) || 0, 1), 0);
                    parse = 0;
                    break;
                case 2:
                    switch (tone = arg) {
                        case "sine":
                        case "square":
                        case "sawtooth":
                        case "triangle":
                        case "piano":
                            parse = 0;
                            break;
                        default:
                            await println("Unknown tone: " + arg, cmd, true);
                            return 1;
                    }
                    break;
                case 3:
                    tuning = Math.max(Math.min(parseFloat(arg) || 0, 1000), 100);
                    parse = 0;
                    break;
                case 4:
                    attack = Math.max(Math.min(parseFloat(arg) || 0, 1), 0);
                    parse = 0;
                    break;
                case 5:
                    release = Math.max(Math.min(parseFloat(arg) || 0, 1), 0);
                    parse = 0;
                    break;
                case 7:
                    normalize = Math.max(Math.min(parseFloat(arg) || 0, 1), 0);
                    parse = 0;
                    break;
                case 6:
                    sampleRate = Math.max(Math.min(parseInt(arg, 10) || 0, 384000), 8000);
                    parse = 0;
                    break;
                default:
                    if (input === "") {
                        input = arg;
                        continue;
                    }
                    if (output === "") {
                        output = arg;
                        continue;
                    }
                    return await invalidArgs(cmd);
            }
        }
    }
    {
        const code = await checkInputFile(input, cmd);
        if (code !== 0)
            return code;
    }
    {
        const code = await checkOutputFile(output ||= fallbackOutputFile("wav"), cmd);
        if (code !== 0)
            return code;
    }
    let audio = nwa.midi2audio(nwa.midi2seq(await readFile(input)), {
        gain: gain,
        tone: tone,
        tunine: tuning,
        attack: attack,
        release: release,
        sampleRate: sampleRate
    });
    if (normalize > 0)
        audio = nwa.normalize(audio, { maxAmplitude: normalize });
    await writeFile(output, nwa.samples2wav(audio));
    return 0;
}
