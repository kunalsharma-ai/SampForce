#!/usr/bin/env bash
# Prints a one-time Console server key (ADR 0153). Use it on the Console sign-in page to:
#   - set up the Console when it has no Super Admin yet ("Set up the Console"), or
#   - choose a new password without email ("Forgot your password?" -> "Use a server key").
#
#   scripts/console-key.sh
#
# The key works once, for 30 minutes. Running this again cancels the previous unused key. Runs inside the api
# container already running from this folder (any compose file), or else a one-off container.
set -euo pipefail
source "$(dirname "$0")/lib.sh"

find_api
api_cli console-key.js
domain="$(env_value DOMAIN)"
echo "Console sign-in: https://${domain:-<your SampForce address>}/operator/login"
