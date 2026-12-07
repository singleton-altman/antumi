#!/bin/sh
# Xcode Cloud clones the repository without Expo's generated ios/ directory.
set -eu

cd "$CI_PRIMARY_REPOSITORY_PATH"

# The workspace pins pnpm 12.5.1 and needs Node 22.13 or newer.
node_ok() {
  command -v node >/dev/null 2>&1 || return 1
  node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)'
}
if ! node_ok; then
  brew install node@22
  export PATH="$(brew --prefix node@22)/bin:$PATH"
fi

corepack enable >/dev/null 2>&1 || true
corepack prepare pnpm@12.5.1 --activate >/dev/null 2>&1 || true

if ! pnpm --version >/dev/null 2>&1; then
  # Corepack 0.31 expects bin/pnpm.cjs; pnpm 12 ships the ESM entry at bin/pnpm.mjs.
  pnpm_dir="$HOME/.cache/node/corepack/v1/pnpm/12.5.1"
  if [ -f "$pnpm_dir/bin/pnpm.mjs" ]; then
    mkdir -p /tmp/pnpm-bin
    printf '#!/bin/sh\nexec node "%s/bin/pnpm.mjs" "$@"\n' "$pnpm_dir" > /tmp/pnpm-bin/pnpm
    chmod +x /tmp/pnpm-bin/pnpm
    export PATH="/tmp/pnpm-bin:$PATH"
  else
    npm install -g pnpm@12.5.1
  fi
fi

pnpm install --frozen-lockfile
cd packages/mobile
if [ ! -f ios/Antumi.xcworkspace/contents.xcworkspacedata ]; then
  pnpm exec expo prebuild --platform ios --clean
else
  (cd ios && pod install)
fi
# Xcode's script phases do not inherit the shell PATH; point them at this Node.
printf 'export NODE_BINARY=%s\n' "$(command -v node)" > ios/.xcode.env.local
