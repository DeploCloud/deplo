#!/usr/bin/env bash
# Puts a release live on this server from the bundle panel-bundle.yml attaches to it,
# with no local build. Usage and switch-back: docs/agents/releasing.md.
set -euo pipefail

die() { echo "live-from-ci: $*" >&2; exit 1; }
tag=${1:-}
[[ $tag == v* ]] || die "usage: $0 <tag> [--no-switch]"
projects=/root/projects
current=$projects/deplo-live-current
asset=deplo-panel-${tag#v}-linux-x64.tar.zst
base=https://github.com/DeploCloud/deplo/releases/download/$tag

work=$(mktemp -d "$projects/.live-from-ci-XXXXXX")
trap 'rm -rf "$work"' EXIT
curl -fsSL --retry 3 -o "$work/$asset" "$base/$asset"
curl -fsSL --retry 3 -o "$work/$asset.sha256" "$base/$asset.sha256"
(cd "$work" && sha256sum -c --quiet "$asset.sha256")
mkdir "$work/app"
zstd -dc "$work/$asset" | tar -xf - -C "$work/app"
rm "$work/$asset"

app=$work/app
read -r btag commit node < "$app/.deplo-bundle"
[ "$btag" = "$tag" ] || die "the bundle is $btag, not $tag"
host_node=$(node -p 'process.versions.node.split(".")[0]')
[ "$node" = "$host_node" ] || die "built on Node $node, this server runs Node $host_node"
[ -s "$app/.next/BUILD_ID" ] || die "the bundle has no .next/BUILD_ID"
(cd "$app" && node -e 'for (const m of ["pg", "sharp", "@next/swc-linux-x64-gnu"]) require(m)') \
  || die "a native module does not load on this server"
install -m 600 "$projects/deplo/.env" "$app/.env"

# The name deplo-main-host-cleanup expects, so it keeps pruning old releases.
dest=$projects/deplo-live-main-${commit:0:8}-$(date -u +%Y%m%d%H%M%S)
mv "$app" "$dest"
echo "laid out $tag in $dest"
[ "${2:-}" = --no-switch ] && exit 0

prev=$(readlink -f "$current")
busy=$(cd "$dest" && node --env-file=.env -e '
const c = new (require("pg").Client)({ connectionString: process.env.DEPLO_DATABASE_URL });
c.connect()
  .then(() => c.query("select count(*)::int n from deployments where status in ($1, $2)", ["queued", "building"]))
  .then((r) => { console.log(r.rows[0].n); return c.end(); });')
[ "$busy" = 0 ] || die "$busy deploys in flight, nothing switched; run it again in a minute"

up() {
  for _ in $(seq 60); do
    curl -fso /dev/null http://127.0.0.1:3000/login && return 0
    sleep 2
  done
  return 1
}
ln -sfn "$dest" "$current"
systemctl restart deplo-panel
if ! up; then
  ln -sfn "$prev" "$current"
  systemctl restart deplo-panel
  die "$tag did not answer on :3000, switched back to $prev"
fi
echo "live: $tag from $dest"
echo "switch back: ln -sfn $prev $current && systemctl restart deplo-panel"
