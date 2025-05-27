#!/bin/env node
import { cmd, args, exit } from "./cli/clinit.js";
import { subcmd } from "./cli/nwaudio.js";
exit(await subcmd("nwaudio", args));
