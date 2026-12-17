#!/usr/bin/env bash
set -euo pipefail

tag=${1:-}
dist=${2:-apps/desktop/dist}
if [[ ! $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  printf 'Usage: bash scripts/publish-mac-r2.sh vX.Y.Z [artifacts directory]\n' >&2
  exit 1
fi
version=${tag#v}
bucket=${R2_BUCKET:-cowoo-downloads}
endpoint="https://${CLOUDFLARE_ACCOUNT_ID:?Set CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com"
if [[ -n ${R2_ACCESS_KEY_ID:-} || -n ${R2_SECRET_ACCESS_KEY:-} ]]; then
  export AWS_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID:?Set R2_ACCESS_KEY_ID}"
  export AWS_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:?Set R2_SECRET_ACCESS_KEY}"
  unset AWS_SESSION_TOKEN AWS_SECURITY_TOKEN
fi
: "${AWS_ACCESS_KEY_ID:?Set R2_ACCESS_KEY_ID in .env or AWS_ACCESS_KEY_ID in the environment}"
: "${AWS_SECRET_ACCESS_KEY:?Set R2_SECRET_ACCESS_KEY in .env or AWS_SECRET_ACCESS_KEY in the environment}"
export AWS_PAGER=''
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required
export AWS_RESPONSE_CHECKSUM_VALIDATION=when_required

asset_prefix="Cowoo-${version}-macOS"
manifest="$dist/latest-macOS.yml"
if ! grep -Fqx -- "version: $version" "$manifest"; then
  printf 'Expected version %s in %s.\n' "$version" "$manifest" >&2
  exit 1
fi
assets=()
for arch in arm64 x64; do
  for ext in dmg zip; do
    file="$asset_prefix-$arch.$ext"
    assets+=("$file" "$file.blockmap")
    if ! grep -Fqx -- "  - url: $file" "$manifest"; then
      printf 'Update manifest does not reference %s.\n' "$file" >&2
      exit 1
    fi
  done
done
for file in "${assets[@]}"; do
  if [[ ! -s "$dist/$file" ]]; then
    printf 'Missing release artifact: %s\n' "$dist/$file" >&2
    exit 1
  fi
done

r2() {
  aws --endpoint-url "$endpoint" --region auto "$@"
}

immutable='public, max-age=31536000, immutable'
short_cache='public, max-age=300, must-revalidate'
release_prefix="releases/$tag"
update_key='mac/latest-macOS.yml'
legacy_update_key='mac/latest-mac.yml'

current_version=''
for key in "$update_key" "$legacy_update_key"; do
  current_key=$(r2 s3api list-objects-v2 --bucket "$bucket" --prefix "$key" --max-keys 1 --query 'Contents[0].Key' --output text)
  if [[ $current_key == "$key" ]]; then
    current_version=$(r2 s3 cp "s3://$bucket/$key" - | awk '$1 == "version:" { print $2 }')
    if [[ ! $current_version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      printf 'Could not read the current R2 release version.\n' >&2
      exit 1
    fi
    break
  fi
done

for file in "${assets[@]}"; do
  key="$release_prefix/$file"
  sha256=$(shasum -a 256 < "$dist/$file" | awk '{ print $1 }')
  # Conditional PUT keeps versioned assets immutable while allowing retries with identical bytes.
  if ! result=$(r2 s3api put-object --bucket "$bucket" --key "$key" --body "$dist/$file" \
    --if-none-match '*' --metadata "sha256=$sha256" --content-type application/octet-stream \
    --cache-control "$immutable" 2>&1); then
    existing=$(r2 s3api head-object --bucket "$bucket" --key "$key" --query Metadata.sha256 --output text 2>/dev/null || true)
    if [[ $existing != "$sha256" ]]; then
      printf '%s\nCannot publish %s. Use a new tag if the bytes changed.\n' "$result" "$key" >&2
      exit 1
    fi
  fi
  r2 s3api copy-object --bucket "$bucket" --copy-source "$bucket/$key" \
    --key "mac/$file" --metadata-directive COPY >/dev/null
done

if [[ -n $current_version && $current_version != "$version" ]]; then
  newest=$(printf '%s\n' "$current_version" "$version" | LC_ALL=C sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)
  if [[ $newest != "$version" ]]; then
    printf 'Archived %s. Current downloads stay on v%s.\n' "$tag" "$current_version"
    exit 0
  fi
fi

for arch in arm64 x64; do
  for alias in "latest/Cowoo-macOS-$arch.dmg" "latest/Cowoo-$arch.dmg"; do
    r2 s3api copy-object --bucket "$bucket" --copy-source "$bucket/$release_prefix/$asset_prefix-$arch.dmg" \
      --key "$alias" --metadata-directive REPLACE \
      --content-type application/x-apple-diskimage --cache-control "$short_cache" >/dev/null
  done
done

# Publish the updater feed only after all of its referenced artifacts exist.
# The legacy feed name keeps existing installations able to discover this release.
for key in "$update_key" "$legacy_update_key"; do
  r2 s3api put-object --bucket "$bucket" --key "$key" --body "$manifest" \
    --content-type application/yaml --cache-control "$short_cache" >/dev/null
done
printf 'Published %s to R2.\n' "$tag"
