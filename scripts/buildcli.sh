#!/bin/sh
cd $(dirname $(realpath -s $0))
rm -rf ../dist/cli/
set -e

if ! [ -d ../node_modules/ ]; then
	npm update -g
	npm install
fi

tsc -p ../src/cli/tsconfig.json
