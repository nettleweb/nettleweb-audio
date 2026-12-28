#!/bin/env node
import { cmd, args, exit } from "./clinit.js";
import { subcmd } from "./nwaudio.js";
exit(await subcmd(cmd, args));
