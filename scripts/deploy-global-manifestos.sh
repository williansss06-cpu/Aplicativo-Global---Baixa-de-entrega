#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(git rev-parse --show-toplevel)"
TARGET="${1:-}"
PROJECT_REF="${SUPABASE_PROJECT_REF:-gdlgceoliupjinkgunxe}"

case "$TARGET" in
  corrected)
    BUNDLE="$ROOT/supabase/functions/global-manifestos/index.js"
    ;;
  rollback-v8)
    BUNDLE="$ROOT/supabase/functions/global-manifestos/rollback-v8.js"
    ;;
  *)
    printf 'Uso: %s {rollback-v8|corrected}\n' "$0" >&2
    exit 2
    ;;
esac

if [[ ! -f "$BUNDLE" ]]; then
  printf 'Bundle não encontrado: %s\n' "$BUNDLE" >&2
  exit 2
fi

if [[ "${DRY_RUN:-0}" == "1" ]]; then
  printf 'Dry run: bundle=%s projeto=%s verify_jwt=true\n' "$TARGET" "$PROJECT_REF"
  exit 0
fi

: "${SUPABASE_ACCESS_TOKEN:?Configure SUPABASE_ACCESS_TOKEN no ambiente seguro; não passe o token como argumento.}"

WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT
mkdir -p "$WORKDIR/supabase/functions/global-manifestos"
cp "$BUNDLE" "$WORKDIR/supabase/functions/global-manifestos/index.ts"
cat > "$WORKDIR/supabase/config.toml" <<'TOML'
[functions.global-manifestos]
verify_jwt = true
TOML

if command -v supabase >/dev/null 2>&1; then
  CLI=(supabase)
else
  CLI=(npx --yes supabase@latest)
fi

"${CLI[@]}" --workdir "$WORKDIR" functions deploy global-manifestos \
  --remote="$PROJECT_REF" --use-api --yes
