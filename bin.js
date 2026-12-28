#!/bin/env node
import { cmd, args, exit } from "./dist/cli/clinit.js";
import { subcmd } from "./dist/cli/nwaudio.js";
exit(await subcmd(cmd, args));
