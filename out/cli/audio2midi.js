import nwa from "@nettleweb/audio";
import { checkReadInputFile, checkWriteOutputFile, fallbackOutputFile, invalidArgs, invalidOpt, println, version } from "./clinit.js";
export default async function audio2midi(cmd, args) {
    let parse = 0 /* Parse.None */;
    let input = "";
    let output = "";
    let tuning;
    let numBins;
    let hopSize;
    let frameSize;
    let minFrequency;
    let binsPerOctave;
    let magnitudeThreshold;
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
                    parse = 1 /* Parse.tuning */;
                    break;
                case "num-bins":
                    parse = 2 /* Parse.numBins */;
                    break;
                case "hop-size":
                    parse = 3 /* Parse.hopSize */;
                    break;
                case "frame-size":
                    parse = 4 /* Parse.frameSize */;
                    break;
                case "min-frequency":
                    parse = 5 /* Parse.minFrequency */;
                    break;
                case "bins-per-octave":
                    parse = 6 /* Parse.binsPerOctave */;
                    break;
                case "magnitude-threshold":
                    parse = 7 /* Parse.magnitudeThreshold */;
                    break;
                default:
                    return await invalidOpt(cmd, op);
            }
        }
        else {
            switch (parse) {
                case 1 /* Parse.tuning */:
                    tuning = parseFloat(arg);
                    parse = 0 /* Parse.None */;
                    break;
                case 2 /* Parse.numBins */:
                    numBins = parseInt(arg, 10);
                    parse = 0 /* Parse.None */;
                    break;
                case 3 /* Parse.hopSize */:
                    hopSize = parseInt(arg, 10);
                    parse = 0 /* Parse.None */;
                    break;
                case 4 /* Parse.frameSize */:
                    frameSize = parseInt(arg, 10);
                    parse = 0 /* Parse.None */;
                    break;
                case 5 /* Parse.minFrequency */:
                    minFrequency = parseFloat(arg);
                    parse = 0 /* Parse.None */;
                    break;
                case 6 /* Parse.binsPerOctave */:
                    binsPerOctave = parseInt(arg, 10);
                    parse = 0 /* Parse.None */;
                    break;
                case 7 /* Parse.magnitudeThreshold */:
                    magnitudeThreshold = parseFloat(arg);
                    parse = 0 /* Parse.None */;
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
    const buffer = await checkReadInputFile(input, cmd);
    if (buffer == null)
        return 1;
    const samples = nwa.wav2samples(buffer);
    nwa.normalize(samples.samples, { maxAmplitude: 1.0 });
    return (await checkWriteOutputFile(output || fallbackOutputFile("mid"), cmd, nwa.seq2midi(nwa.audio2midi(samples, {
        tuning: tuning,
        numBins: numBins,
        hopSize: hopSize,
        frameSize: frameSize,
        minFrequency: minFrequency,
        binsPerOctave: binsPerOctave,
        magnitudeThreshold: magnitudeThreshold,
        progressCallback: (time, mag) => {
            console.log("Processed (sec): " + time.toFixed(2) + ", Current Maximum Magnitude: " + mag);
        }
    })))) ? 0 : 1;
}
