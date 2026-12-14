#!/usr/bin/env bash

set -euo pipefail

if [[ "$#" -lt 2 ]]; then
  echo "usage: $0 <buildpack-archive> <buildpack-dir> [<buildpack-dir> ...]" >&2
  exit 64
fi

archive="$1"
shift

if [[ ! -f "${archive}" ]]; then
  echo "archive does not exist: ${archive}" >&2
  exit 1
fi

tmp_dir="$(mktemp -d)"
trap 'rm -rf "${tmp_dir}"' EXIT

oci_dir="${tmp_dir}/oci"
root_dir="${tmp_dir}/root"
mkdir -p "${oci_dir}" "${root_dir}"

tar -xf "${archive}" -C "${oci_dir}"

for blob in "${oci_dir}"/blobs/sha256/*; do
  if tar -tf "${blob}" >/dev/null 2>&1; then
    tar -xf "${blob}" -C "${root_dir}"
  fi
done

for source_dir in "$@"; do
  descriptor="${source_dir}/buildpack.toml"
  buildpack_id="$(awk -F' *= *' '$1 == "id" { gsub(/"/, "", $2); print $2; exit }' "${descriptor}")"
  buildpack_version="$(awk -F' *= *' '$1 == "version" { gsub(/"/, "", $2); print $2; exit }' "${descriptor}")"
  if [[ -z "${buildpack_id}" || -z "${buildpack_version}" ]]; then
    echo "failed to resolve buildpack id/version from ${descriptor}" >&2
    exit 1
  fi

  buildpack_root="${root_dir}/cnb/buildpacks/${buildpack_id}/${buildpack_version}"
  if ! cmp -s "${descriptor}" "${buildpack_root}/buildpack.toml"; then
    echo "${buildpack_id}: packaged buildpack.toml is missing or differs from staged content" >&2
    exit 1
  fi

  for directory in bin src; do
    [[ -d "${source_dir}/${directory}" ]] || continue
    while IFS= read -r -d '' source_file; do
      relative_path="${source_file#"${source_dir}/"}"
      packaged_file="${buildpack_root}/${relative_path}"
      if ! cmp -s "${source_file}" "${packaged_file}"; then
        echo "${buildpack_id}: packaged ${relative_path} is missing or differs from staged content" >&2
        exit 1
      fi
      if [[ -x "${source_file}" && ! -x "${packaged_file}" ]]; then
        echo "${buildpack_id}: packaged ${relative_path} is not executable" >&2
        exit 1
      fi
    done < <(find "${source_dir}/${directory}" -type f -print0)
  done

  for unexpected_path in package.json package.toml tests; do
    if [[ -e "${buildpack_root}/${unexpected_path}" ]]; then
      echo "${buildpack_id}: unexpected packaged source artifact: ${unexpected_path}" >&2
      exit 1
    fi
  done
  echo "verified /cnb/buildpacks/${buildpack_id}/${buildpack_version}"
done
