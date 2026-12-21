# Canales: ONDA Test, app oficial y web (PC)

El mismo código se publica en tres canales. onda-music `main` se incorpora entero en spotv3 `master` (la web de `spotv3.vercel.app`), así que **un cambio de interfaz llega a todos los canales salvo que el código diga lo contrario**.

| Canal | Dónde | Cómo se detecta |
| --- | --- | --- |
| `android-test` | ONDA Test (`app.onda.music.test`) | id del paquete termina en `.test` |
| `android` | app oficial (`app.onda.music`) | Android sin `.test` |
| `web` | navegador / PC | no es Android |

## Cómo limitar un cambio a un canal

```tsx
import { OnlyOn, useChannel, isOn } from "@/lib/channel";

// Interfaz: solo en ONDA Test; en el resto se ve la versión anterior.
<OnlyOn channels={["android-test"]} fallback={<VersionAnterior />}>
  <VersionNueva />
</OnlyOn>

// Lógica:
const channel = useChannel(); // null mientras se averigua en Android
if (isOn(channel, ["android-test", "android"])) { /* … */ }
```

Para **pasar un cambio a otro canal**, añade el canal a la lista (`["android-test", "android"]` → app oficial, `+ "web"` → PC). Cuando esté en los tres, quita `OnlyOn` y deja solo la versión nueva.

Mientras no se sabe el canal (un instante al arrancar en Android), `OnlyOn` no muestra nada: lo exclusivo de un canal nunca aparece por error en otro. Si Android no responde, se asume la app oficial.

## Convención y aviso en CI

- Un commit «(solo ONDA Test)» `[apk-test]` que cambia la interfaz debe usar `OnlyOn`, `useChannel()` o el Laboratorio (`useLabEnabled()`).
- El workflow (`.github/scripts/check-channels.sh`) muestra un **aviso** (no bloquea) si el commit dice «solo ONDA Test» y cambia `src/components`, `src/hooks` o `src/app` sin usarlos.

Ejemplo real: `PlaylistModeBar` (`src/components/ui.tsx`) muestra el botón único de modos solo en ONDA Test y los cuatro botones clásicos en la app oficial y la web.
