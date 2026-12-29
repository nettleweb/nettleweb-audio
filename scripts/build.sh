#!/bin/sh
cd $(dirname $(realpath -s $0))
rm -rf ../dist/
set -e

if ! [ -d ../node_modules/ ]; then
	npm update -g
	npm install
fi

tsc -p ../src/tsconfig.json
chmod 0770 ../dist/cli/main.js
