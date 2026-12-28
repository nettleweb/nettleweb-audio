#!/bin/sh
cd $(dirname $(realpath -s $0))
rm -rf ../dist/core/
set -e

if ! [ -d ../node_modules/ ]; then
	npm update -g
	npm install
fi

tsc -p ../src/core/tsconfig.json
