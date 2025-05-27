import nwa from "@nettleweb/audio";
import { checkInputFile, checkOutputFile, fallbackOutputFile, invalidArgs, invalidOpt, println, readFile, version, writeFile } from "./clinit.js";
export default async function resample(cmd, args) {
    let parse = 0;
    let input = "";
    let output = "";
    let float = false;
    let channels = 1;
    let sampleRate = 48000;
    let bitsPerSample = 16;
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
	--float				Output WAV file in float instead of PCM format.
	--channels			The number of channels in the output file. (Default: 1)
	--sample-rate		The sample rate for the output file. (Default: 48000)
	--bits-per-sample	The bit depth of the output file. (Default: 16)

	--help		Show this help message and exit.
	--version	Show version information and exit.`);
                    return 0;
                case "version":
                    await version();
                    return 0;
                case "float":
                    float = true;
                    break;
                case "channels":
                    parse = 1;
                    break;
                case "sample-rate":
                    parse = 2;
                    break;
                case "bits-per-sample":
                    parse = 3;
                    break;
                default:
                    return await invalidOpt(cmd, op);
            }
        }
        else {
            switch (parse) {
                case 1:
                    channels = Math.max(Math.min(parseInt(arg, 10) || 0, 65535), 1);
                    parse = 0;
                    break;
                case 2:
                    sampleRate = Math.max(Math.min(parseInt(arg, 10) || 0, 384000), 8000);
                    parse = 0;
                    break;
                case 3:
                    switch (bitsPerSample = parseInt(arg, 10)) {
                        case 8:
                        case 16:
                        case 24:
                        case 32:
                        case 64:
                            parse = 0;
                            break;
                        default:
                            await println("Unsupported bit depth: " + bitsPerSample, cmd, true);
                            return 1;
                    }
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
    await writeFile(output, nwa.samples2wav(nwa.resample(nwa.wav2samples(await readFile(input)), {
        float: float,
        outputChannels: channels,
        outputSampleRate: sampleRate,
        outputBitsPerSample: bitsPerSample
    })));
    return 0;
}
