#!/usr/bin/env bash
set -euo pipefail
project=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
export LC_ALL=C
exec /usr/bin/python3 -B "$project/scripts/check_environment.py" "$@"
