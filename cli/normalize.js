import nwa from "@nettleweb/audio";
import { checkInputFile, checkOutputFile, fallbackOutputFile, invalidArgs, invalidOpt, println, readFile, version, writeFile } from "./clinit.js";
export default async function normalize(cmd, args) {
    let parse = 0;
    let input = "";
    let output = "";
    let maxAmplitude = 0.8;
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
	--max-amplitude		The peak amplitude to normalize the audio into.

	--help		Show this help message and exit.
	--version	Show version information and exit.`);
                    return 0;
                case "version":
                    await version();
                    return 0;
                case "max-amplitude":
                    parse = 1;
                    break;
                default:
                    return await invalidOpt(cmd, op);
            }
        }
        else if (parse === 1) {
            maxAmplitude = Math.max(Math.min(parseFloat(arg) || 0, 1), 0);
            parse = 0;
        }
        else {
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
    await writeFile(output, nwa.samples2wav(nwa.normalize(nwa.wav2samples(await readFile(input)), {
        maxAmplitude: maxAmplitude
    })));
    return 0;
}
