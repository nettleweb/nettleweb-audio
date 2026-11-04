#!/bin/env node
import { cmd, args, exit } from "./out/cli/clinit.js";
import { subcmd } from "./out/cli/nwaudio.js";
exit(await subcmd("nwaudio", args));
