#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
runtime_dir="$PWD/node_modules/.cache/perpwake-mainnet"
mkdir -p "$runtime_dir"
for name in lighter-signer.wasm wasm_exec.js; do
  case "$name" in
    lighter-signer.wasm) expected=f3d19f709ae6ae61e43af80cbc98dee1c5edc75d ;;
    wasm_exec.js) expected=ce1f88859cc5c383e7ef37467bedf049407d07bc ;;
  esac
  tmpfile=$(mktemp "$runtime_dir/download.XXXXXX")
  curl -fsSL "https://raw.githubusercontent.com/ccxt/ccxt/v4.5.96/ts/src/test/static/binaries/$name" -o "$tmpfile"
  test "$(git hash-object "$tmpfile")" = "$expected"
  mv "$tmpfile" "$runtime_dir/$name"
done
python3 -m venv "$runtime_dir/edgex"
"$runtime_dir/edgex/bin/python" -m pip install --disable-pip-version-check 'git+https://github.com/edgex-Tech/edgex-python-sdk.git@487274d97cd1b77e05a759dbdf75e191582adefc'
