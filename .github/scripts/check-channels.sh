#!/usr/bin/env bash
# Aviso (no bloquea): un commit «(solo ONDA Test)» que cambia la interfaz sin
# usar <OnlyOn>, useChannel() ni el Laboratorio también llegará a la web y a
# la app oficial, porque onda-music main se incorpora entero en spotv3.
set -euo pipefail
msg=$(git log -1 --format=%B)
case "$msg" in *"solo ONDA Test"*) ;; *) exit 0 ;; esac
if ! git rev-parse -q --verify HEAD~1 >/dev/null; then
  echo "::notice title=Canales::No hay commit anterior para comparar."
  exit 0
fi
changed=$(git diff --name-only HEAD~1 HEAD -- 'src/components/**' 'src/hooks/**' 'src/app/**' | grep -v '\.test\.' || true)
[ -z "$changed" ] && exit 0
if git diff HEAD~1 HEAD -- $changed | grep -qE '^\+.*(OnlyOn|useChannel|isOn\(|useLabEnabled|detectLabEnabled)'; then
  exit 0
fi
echo "::warning title=Canales::Este commit dice «solo ONDA Test» pero cambia la interfaz sin <OnlyOn>/useChannel(); también llegará a la web y a la app oficial. Archivos: $(echo $changed | tr '\n' ' ')"
