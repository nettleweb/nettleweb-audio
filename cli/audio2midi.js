import nwa from "@nettleweb/audio";
import { checkInputFile, checkOutputFile, fallbackOutputFile, invalidArgs, invalidOpt, println, readFile, version, writeFile } from "./clinit.js";
export default async function audio2midi(cmd, args) {
    let parse = 0;
    let input = "";
    let output = "";
    let tuning = 440;
    let numBins = 84;
    let hopSize = 1024;
    let frameSize = 4096;
    let minFrequency = 27.5;
    let binsPerOctave = 12;
    let magnitudeThreshold = 10;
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
                    parse = 1;
                    break;
                case "num-bins":
                    parse = 2;
                    break;
                case "hop-size":
                    parse = 3;
                    break;
                case "frame-size":
                    parse = 4;
                    break;
                case "min-frequency":
                    parse = 5;
                    break;
                case "bins-per-octave":
                    parse = 6;
                    break;
                case "magnitude-threshold":
                    parse = 7;
                    break;
                default:
                    return await invalidOpt(cmd, op);
            }
        }
        else {
            switch (parse) {
                case 1:
                    tuning = Math.max(Math.min(parseFloat(arg) || 0, 1000), 100);
                    parse = 0;
                    break;
                case 2:
                    numBins = parseInt(arg, 10);
                    parse = 0;
                    break;
                case 3:
                    hopSize = parseInt(arg, 10);
                    parse = 0;
                    break;
                case 4:
                    frameSize = parseInt(arg, 10);
                    parse = 0;
                    break;
                case 5:
                    minFrequency = parseFloat(arg);
                    parse = 0;
                    break;
                case 6:
                    binsPerOctave = parseInt(arg, 10);
                    parse = 0;
                    break;
                case 7:
                    magnitudeThreshold = parseFloat(arg);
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
        const code = await checkOutputFile(output ||= fallbackOutputFile("mid"), cmd);
        if (code !== 0)
            return code;
    }
    let audio = nwa.wav2samples(await readFile(input));
    if (audio.audioFormat !== 1)
        audio = nwa.resample(audio);
    await writeFile(output, nwa.seq2midi(nwa.audio2midi(audio, {
        tuning: tuning,
        numBins: numBins,
        hopSize: hopSize,
        frameSize: frameSize,
        minFrequency: minFrequency,
        binsPerOctave: binsPerOctave,
        magnitudeThreshold: magnitudeThreshold,
        progressCallback: (t, m) => {
            console.log(`Processed up to ${t.toFixed(2)} s. Current max mag: ${m.toFixed(2)}`);
        }
    })));
    return 0;
}
