# Bitácora

Registro del trabajo en ONDA, lo más reciente arriba. Cada entrada dice qué se hizo, cómo se comprobó y qué sigue. Lo que falta por hacer vive en [PENDIENTES.md](PENDIENTES.md).

Formato de una entrada:

```markdown
## AAAA-MM-DD · Título corto

**Hecho:** qué cambió y por qué.
**Comprobado:** comandos y resultado real.
**Sin comprobar:** lo que no se pudo probar y el motivo.
**Sigue:** el próximo paso.
```

## 2026-12-19 · Auditoría y documentación de trabajo

**Hecho:**

- Se creó la rama `neutron` desde `4caa8de`, con un commit inicial vacío (`399356d`).
- Se revisó el proyecto: interfaz, reproductores, rutas de API, servicios de Spotify y YouTube, código Android, pruebas y CI. Los módulos centrales se leyeron por dentro; de otros, sobre todo pantallas y efectos de audio, solo su estructura.
- Se escribieron `CLAUDE.md`, la arquitectura, el diccionario, los pendientes, el modo nocturno y esta bitácora.
- Se añadió `scripts/salud-pc.ps1`, que muestra el estado del PC sin cambiar nada.
- No se modificó el código de la app. Los hallazgos están en pendientes, de P-01 a P-09.

**Comprobado:**

- Los métodos del diccionario existen en el código, buscados por nombre.
- `npm ci` terminó bien, en 21 minutos por la carga del PC.

**Sin comprobar:**

- El estado inicial de lint, tipos y pruebas: se estaba ejecutando al escribir esta entrada.
- La compilación de Android y las pruebas Java: este PC tiene Java 8 y no tiene el SDK. Las valida GitHub Actions.
- Los hallazgos salen de leer el código; ninguno se ha reproducido en un teléfono.

**Sigue:** anotar el resultado de las comprobaciones y empezar la tarea que escriba el usuario.
