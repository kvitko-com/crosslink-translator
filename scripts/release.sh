# Sourced from the project root by both packagers. The home page uses the same manifest.
start_release() {
  version=$(node -p 'require("./package.json").version')
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo 'Use major.minor.patch in package.json.'; return 1; }
  [[ "${CROSSLINK_RELEASE:-$version}" = "$version" ]] || { echo 'Change package.json before changing the release number.'; return 1; }
  prefix="$1"
  releases="$PWD/Documentation"
  mkdir -p "$releases"
  filename="$prefix-$version.zip"
  target="$releases/$filename"
  ledger="$releases/Release history.md"
  if [[ -e "$target" ]] || { [[ -f "$ledger" ]] && grep -Fq "| $filename |" "$ledger"; }; then
    echo "Already published $filename. Increment the package.json version for a new release."
    return 1
  fi
  work=$(mktemp -d "$releases/.staging.XXXXXXXX")
  trap 'rm -rf -- "$work"' EXIT
  dir="$work/Crosslink Translator"
}
publish_release() {
  local id="$1" digest previous trash
  unzip -tq "$work/$filename"
  digest=$(shasum -a 256 "$work/$filename" | awk '{print $1}')
  if [[ ! -e "$ledger" ]]; then
    printf '# Crosslink Translator release history\n\n| Date | Version | Package | Image | SHA-256 |\n| --- | --- | --- | --- | --- |\n' > "$ledger"
  fi
  mv "$work/$filename" "$target"
  printf '| %s | %s | %s | %s | %s |\n' "$(date +%F)" "$version" "$filename" "$id" "$digest" >> "$ledger"
  for previous in "$releases/$prefix-"[0-9]*.zip "$releases/${prefix/-Translator/}-"[0-9]*.zip; do
    [[ -f "$previous" && "$previous" != "$target" ]] || continue
    # Only retire intact archives recorded by this packager.
    grep -F "| $(basename "$previous") |" "$ledger" | grep -Fq "$(shasum -a 256 "$previous" | awk '{print $1}')" || continue
    if [[ -d "$HOME/.Trash" ]]; then
      trash=$(mktemp -d "$HOME/.Trash/Crosslink-release.XXXXXXXX")
      mv "$previous" "$trash/"
    else
      echo "Previous archive retained at $previous (no Mac Trash available)."
    fi
  done
  echo "$target"
}
