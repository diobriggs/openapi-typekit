#!/bin/sh
set -e
SPEC="${1:-openapi.yaml}"
openapi-typescript "$SPEC" -o src/api.d.ts
