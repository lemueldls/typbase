#!/usr/bin/env bash

# Writes software.release records for a GitHub release. The release must be
# public before this runs, since the manifest points at its asset URLs.
# Missing ATP credentials skip the step; release.software is optional.

set -euo pipefail

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$script_dir/lib.sh"

require TAG

repo=${GITHUB_REPOSITORY:-lemueldls/typbase}
project=${RELEASE_SOFTWARE_PROJECT:-typbase}
channel=${RELEASE_SOFTWARE_CHANNEL:-latest}
cli=${RELEASE_SOFTWARE_CLI:-packages/cli/dist/index.mjs}

if [[ -z "${ATP_IDENTIFIER:-}" || -z "${ATP_PASSWORD:-}" ]]; then
    echo "ATP_IDENTIFIER/ATP_PASSWORD not set; skipping release.software."
    exit 0
fi

[[ -f "$cli" ]] || die "release.software needs the CLI build at $cli"

node "$cli" release publish \
    --repo "$repo" \
    --tag "$TAG" \
    --project "$project" \
    --channel "$channel"
