import nwa from "@nettleweb/audio";
import { checkReadInputFile, checkWriteOutputFile, fallbackOutputFile, invalidArgs, invalidOpt, println, version } from "./clinit.js";
export default async function normalize(cmd, args) {
    let parse = 0 /* Parse.None */;
    let input = "";
    let output = "";
    let wavFormat;
    let maxAmplitude;
    for (const arg of args) {
        if (arg[0] === "-") {
            const op = arg[1] === "-" ? arg.slice(2) : arg.slice(1);
            switch (op) {
                case "help":
                    await version();
                    await println(`
Usage:
	normalize [OPTION...] <input-file> <output-file>

Options:
	--max-amplitude		The peak amplitude, must be between 0.0 and 1.0 (Default: 0.8)
	--wav-format		Specify the sampling format for the WAV output. (Default: float32)

	--help		Show this help message and exit.
	--version	Show version information and exit.`);
                    return 0;
                case "version":
                    await version();
                    return 0;
                case "wav-format":
                    parse = 1 /* Parse.wavFormat */;
                    break;
                case "max-amplitude":
                    parse = 2 /* Parse.maxAmplitude */;
                    break;
                default:
                    return await invalidOpt(cmd, op);
            }
        }
        else if (parse === 1 /* Parse.wavFormat */) {
            wavFormat = arg;
            parse = 0 /* Parse.None */;
        }
        else if (parse === 2 /* Parse.maxAmplitude */) {
            maxAmplitude = parseFloat(arg);
            parse = 0 /* Parse.None */;
        }
        else {
            if (input === "")
                input = arg;
            else if (output === "")
                output = arg;
            else
                return await invalidArgs(cmd);
        }
    }
    let audioFormat;
    let bitsPerSample;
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
    const buffer = await checkReadInputFile(input, cmd);
    if (buffer == null)
        return 1;
    const samples = nwa.wav2samples(buffer);
    nwa.normalize(samples.samples, {
        maxAmplitude: maxAmplitude
    });
    return (await checkWriteOutputFile(output || fallbackOutputFile("wav"), cmd, nwa.samples2wav(samples, {
        audioFormat: audioFormat,
        bitsPerSample: bitsPerSample
    }))) ? 0 : 1;
}
