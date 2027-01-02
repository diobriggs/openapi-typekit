#!/bin/sh
set -e
SPEC="${1:-openapi.yaml}"
openapi-typekit "$SPEC" -o src/api.d.ts
