#!/usr/bin/env bash

# Adds a download table to a draft release, leaving the generated changelog
# below it. Runs after desktop and Android upload assets so the table uses the
# names GitHub actually has.

set -euo pipefail

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$script_dir/lib.sh"

require TAG

repo=${GITHUB_REPOSITORY:-lemueldls/typbase}
version=${TAG#typbase-v}
[[ "$version" != "$TAG" ]] || die "Tag $TAG does not start with typbase-v"

body_file=$(mktemp)
assets_file=$(mktemp)
notes_file=$(mktemp)
trap 'rm -f "$body_file" "$assets_file" "$notes_file"' EXIT

gh release view "$TAG" --repo "$repo" --json body --jq .body > "$body_file"
gh release view "$TAG" --repo "$repo" --json assets --jq \
    '.assets[] | [.name, .size] | @tsv' > "$assets_file"

# Re-running the release workflow must replace the section, not stack copies.
changelog_file=$(mktemp)
trap 'rm -f "$body_file" "$assets_file" "$notes_file" "$changelog_file"' EXIT
awk '
    /<!-- typbase-release-links:start -->/ { skip = 1; next }
    /<!-- typbase-release-links:end -->/ { skip = 0; next }
    !skip
' "$body_file" > "$changelog_file"

release_url="https://github.com/$repo/releases/tag/$TAG"

{
    echo "<!-- typbase-release-links:start -->"
    echo
    echo "## Downloads"
    echo
    echo "| Platform | Downloads |"
    echo "| --- | --- |"

    declare -A groups=([macOS]="" [Windows]="" [Linux]="" [Android]="")
    order=(macOS Windows Linux Android)

    while IFS=$'\t' read -r name _size; do
        [[ -n "$name" ]] || continue
        case "$name" in
            *.dmg)
                platform="macOS"
                label="Universal DMG"
                ;;
            *.msi)
                platform="Windows"
                label="MSI installer"
                ;;
            *.exe)
                platform="Windows"
                if [[ "$name" == binary_* ]]; then
                    label="Portable"
                else
                    label="Installer"
                fi
                ;;
            *.AppImage)
                platform="Linux"
                label="AppImage"
                ;;
            *.deb)
                platform="Linux"
                label="Debian"
                ;;
            *.rpm)
                platform="Linux"
                label="RPM"
                ;;
            *.xbps)
                platform="Linux"
                label="Void"
                ;;
            *.apk)
                platform="Android"
                label=${name#Typbase_${version}_}
                label=${label%.apk}
                ;;
            *) continue ;;
        esac

        groups[$platform]+="[$label](https://github.com/$repo/releases/download/$TAG/$name) · "
    done < "$assets_file"

    found=0
    for platform in "${order[@]}"; do
        links=${groups[$platform]% · }
        [[ -n "$links" ]] || continue
        found=1
        echo "| $platform | $links |"
    done

    if [[ "$found" == 0 ]]; then
        echo "| All downloads | [Release page]($release_url) |"
    fi

    echo
    echo "## Changes"
    echo
    echo "<!-- typbase-release-links:end -->"
    echo
    awk '
        !removed && /^## \[[0-9]+\.[0-9]+\.[0-9]+\]/ { removed = 1; next }
        !started && /^[[:space:]]*$/ { next }
        { started = 1; print }
    ' "$changelog_file"
} > "$notes_file"

gh release edit "$TAG" --repo "$repo" --notes-file "$notes_file"
