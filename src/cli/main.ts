#!/bin/env node
import { cmd, args, exit } from "./clinit.ts";
import { subcmd } from "./nwaudio.ts";
exit(await subcmd(cmd, args));
