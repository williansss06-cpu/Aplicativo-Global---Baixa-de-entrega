#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(git rev-parse --show-toplevel)"
MODE="${1:-}"
PROJECT_REF="${SUPABASE_PROJECT_REF:-gdlgceoliupjinkgunxe}"
SOURCE_DIR="$ROOT/supabase/functions/global-manifestos"
BACKUP_DIR="$ROOT/supabase/backups/global-manifestos-v16"

case "$MODE" in
  deploy-v17|rollback-v16) ;;
  *) printf 'Uso: %s {deploy-v17|rollback-v16}\n' "$0" >&2; exit 2 ;;
esac

FUNCTION_DIR="$(mktemp -d)"
trap 'rm -rf "$FUNCTION_DIR"' EXIT
mkdir -p "$FUNCTION_DIR/supabase/functions/global-manifestos"

if [[ "$MODE" == "deploy-v17" ]]; then
  npx --yes esbuild@0.24.2 "$SOURCE_DIR/index.ts" \
    --bundle --minify --format=esm --platform=neutral --target=es2022 \
    '--external:npm:*' --outfile="$FUNCTION_DIR/supabase/functions/global-manifestos/index.ts"
  if grep -Fq 'global-driver-core.js' "$FUNCTION_DIR/supabase/functions/global-manifestos/index.ts"; then
    echo 'Dependência relativa não incorporada ao bundle; deploy cancelado.' >&2
    exit 3
  fi
  node --input-type=module --check < "$FUNCTION_DIR/supabase/functions/global-manifestos/index.ts"
else
  cp "$BACKUP_DIR/index.ts" "$FUNCTION_DIR/supabase/functions/global-manifestos/index.ts"
  cp "$BACKUP_DIR/global-driver-core.js" "$FUNCTION_DIR/supabase/functions/global-manifestos/global-driver-core.js"
  npx --yes esbuild@0.24.2 "$BACKUP_DIR/index.ts" \
    --bundle --minify --format=esm --platform=neutral --target=es2022 \
    '--external:npm:*' --outfile="$FUNCTION_DIR/rollback-validation.mjs"
  node --check "$FUNCTION_DIR/rollback-validation.mjs"
fi

cat > "$FUNCTION_DIR/supabase/config.toml" <<'TOML'
[functions.global-manifestos]
verify_jwt = true
TOML
sha256sum "$FUNCTION_DIR/supabase/functions/global-manifestos"/*

if [[ "${DRY_RUN:-0}" == "1" ]]; then
  echo "Dry run validado: $MODE; projeto=$PROJECT_REF; verify_jwt=true"
  exit 0
fi

: "${SUPABASE_ACCESS_TOKEN:?Configure SUPABASE_ACCESS_TOKEN apenas como secret do GitHub Actions.}"

if command -v supabase >/dev/null 2>&1; then
  CLI=(supabase)
else
  CLI=(npx --yes supabase@3.6.0)
fi
"${CLI[@]}" --workdir "$FUNCTION_DIR/supabase" functions deploy global-manifestos \
  --project-ref "$PROJECT_REF" --use-api --yes
