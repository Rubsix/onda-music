#!/usr/bin/env bash
# Solo firma de PRUEBA. Nunca generar/publicar una firma de producción aquí.
set -euo pipefail
DEST="$RUNNER_TEMP/onda-debug-signing"
mkdir -p "$DEST"
KEYSTORE="$DEST/debug.keystore"
if [ -n "${ONDA_DEBUG_KEYSTORE_BASE64:-}" ]; then
  python3 - "$KEYSTORE" <<'PY'
import base64, os, pathlib, sys
pathlib.Path(sys.argv[1]).write_bytes(base64.b64decode(os.environ['ONDA_DEBUG_KEYSTORE_BASE64'], validate=True))
PY
else
  gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=ONDA-debug-signing&per_page=100" > "$DEST/artifacts.json"
  RUN=$(python3 - "$DEST/artifacts.json" <<'PY'
import json, os, sys
items = [a for a in json.load(open(sys.argv[1]))['artifacts'] if a.get('name') == 'ONDA-debug-signing' and a.get('workflow_run', {}).get('head_branch') == os.environ['GITHUB_REF_NAME']]
items.sort(key=lambda a: a['created_at'], reverse=True)
valid = next((a for a in items if not a['expired']), None)
if valid: print(valid['workflow_run']['id'])
elif items: print('expired')
PY
)
  if [ "$RUN" = expired ]; then
    echo '::error::La copia de la firma debug caducó. Restaura tu copia como secret ONDA_DEBUG_KEYSTORE_BASE64; no se generará otra silenciosamente.'
    exit 1
  fi
  if [ -n "$RUN" ]; then
    gh run download "$RUN" --repo "$GITHUB_REPOSITORY" --name ONDA-debug-signing --dir "$DEST/restored"
    cp "$DEST/restored/debug.keystore" "$KEYSTORE"
  else
    keytool -genkeypair -keystore "$KEYSTORE" -storepass android -keypass android -alias androiddebugkey -dname 'CN=Android Debug,O=Android,C=US' -keyalg RSA -keysize 2048 -storetype JKS -validity 10000 >/dev/null 2>&1
    echo '::notice::Primera firma debug persistente de esta rama. Los APK anteriores con firma efímera no se pueden actualizar directamente.'
  fi
fi
# Validar antes de compilar. No imprimir la clave privada ni su contenido.
keytool -list -keystore "$KEYSTORE" -storepass android -alias androiddebugkey >/dev/null
CERT=$(keytool -exportcert -keystore "$KEYSTORE" -storepass android -alias androiddebugkey 2>/dev/null | sha256sum | cut -d' ' -f1)
echo "::notice title=Certificado público de prueba::SHA256 $CERT"
chmod 600 "$KEYSTORE"
echo "ONDA_DEBUG_KEYSTORE=$KEYSTORE" >> "$GITHUB_ENV"
