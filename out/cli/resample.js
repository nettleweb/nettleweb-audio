import nwa from "@nettleweb/audio";
import { checkReadInputFile, checkWriteOutputFile, fallbackOutputFile, invalidArgs, invalidOpt, println, version } from "./clinit.js";
export default async function resample(cmd, args) {
    let parse = 0;
    let input = "";
    let output = "";
    let channels;
    let wavFormat;
    let sampleRate;
    for (const arg of args) {
        if (arg[0] === "-") {
            const op = arg[1] === "-" ? arg.slice(2) : arg.slice(1);
            switch (op) {
                case "help":
                    await version();
                    await println(`
Usage:
	resample [OPTION...] <input-file> <output-file>

Options:
	--channels			The number of channels in the output file. (Default: 1)
	--wav-format		The sampling format for the output file. (Default: float32)
	--sample-rate		The sample rate for the output file. (Default: 48000)

	--help		Show this help message and exit.
	--version	Show version information and exit.`);
                    return 0;
                case "version":
                    await version();
                    return 0;
                case "channels":
                    parse = 1 /* Parse.channels */;
                    break;
                case "wav-format":
                    parse = 2 /* Parse.wavFormat */;
                    break;
                case "sample-rate":
                    parse = 3 /* Parse.sampleRate */;
                    break;
                default:
                    return await invalidOpt(cmd, op);
            }
        }
        else {
            switch (parse) {
                case 1 /* Parse.channels */:
                    channels = parseInt(arg, 10);
                    parse = 0 /* Parse.None */;
                    break;
                case 2 /* Parse.wavFormat */:
                    wavFormat = arg;
                    parse = 0 /* Parse.None */;
                    break;
                case 3 /* Parse.sampleRate */:
                    sampleRate = parseInt(arg, 10);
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
    return (await checkWriteOutputFile(output || fallbackOutputFile("wav"), cmd, nwa.samples2wav(nwa.resample(nwa.wav2samples(buffer), {
        outputChannels: channels,
        outputSampleRate: sampleRate
    }), {
        audioFormat: audioFormat,
        bitsPerSample: bitsPerSample
    }))) ? 0 : 1;
}
