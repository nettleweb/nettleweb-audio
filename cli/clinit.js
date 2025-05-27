import fs from "fs";
import Path from "path";
import process from "process";
import NettleWeb from "@nettleweb/core";
const { env, argv: args, exit, stdin, stdout, stderr } = process;
const cmd = Path.basename(args.splice(0, 2)[1]);
env["LANG"] = "C.UTF-8";
env["LC_ALL"] = "C.UTF-8";
stdin.setEncoding("utf-8");
stdout.setDefaultEncoding("utf-8");
stderr.setDefaultEncoding("utf-8");
const packageJson = Path.join(Path.dirname(import.meta.dirname), "package.json");
export var NTON = NettleWeb.NTON;
export var ASCII = NettleWeb.ASCII;
export function println(text, cmd, err) {
    if (cmd != null && text.length > 0)
        text = cmd + ": " + text;
    return new Promise((resolve, reject) => {
        (err ? stderr : stdout).write(text + "\n", "utf-8", (err) => {
            if (err != null)
                reject(err);
            else
                resolve();
        });
    });
}
export async function version() {
    await println("nwaudio v" + JSON.parse(ASCII.decode(await readFile(packageJson))).version + " (Node.js " + process.version + ")");
}
export async function invalidOpt(cmd, arg) {
    await println("Invalid option: -" + arg + "\nTry '" + cmd + " --help' for more information.", cmd, true);
    return 1;
}
export async function invalidArgs(cmd) {
    await println("Invalid arguments.\n Try '" + cmd + " --help' for more information.", cmd, true);
    return 1;
}
export async function readFile(path) {
    const fd = await fs.promises.open(path, "r", 0o600);
    const buf = await fd.readFile();
    await fd.close();
    return buf;
}
export async function writeFile(path, data) {
    const fd = await fs.promises.open(path, "w", 0o600);
    await fd.writeFile(data);
    await fd.close();
}
export async function checkInputFile(path, cmd) {
    if (path.length < 1) {
        await println("Input file not specified.", cmd);
        return 1;
    }
    if (!fs.existsSync(path)) {
        await println("Input file does not exist: " + path, cmd, true);
        return 1;
    }
    if (!fs.statSync(path, { bigint: true, throwIfNoEntry: true }).isFile()) {
        await println("Input file is not a regular file: " + path, cmd, true);
        return 1;
    }
    return 0;
}
export async function checkOutputFile(path, cmd) {
    if (fs.existsSync(path)) {
        await println("Output file already exists: " + path, cmd, true);
        return 1;
    }
    try {
        await fs.promises.mkdir(Path.dirname(Path.resolve(path)), {
            mode: 0o700,
            recursive: true
        });
        return 0;
    }
    catch (err) {
        await println("Failed to create directory for the output file.", cmd, true);
        return 1;
    }
}
export function fallbackOutputFile(ext) {
    let name = "out." + ext;
    for (let i = 0; fs.existsSync(name); i++)
        name = "out_" + i + "." + ext;
    return name;
}
export { cmd, args, exit, stdin, stdout, stderr, process };
