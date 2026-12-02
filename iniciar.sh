#!/bin/sh
cd "$(dirname "$0")" || exit 1
[ -d node_modules/@frutiger.js ] || npm ci || exit 1
exec npm start -- --open
