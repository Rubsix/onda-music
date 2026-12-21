# Modo nocturno

Trabajo de corrido mientras el usuario no está. Empieza cuando él diga «modo nocturno» o deje una tarea para la noche, y termina cuando escriba «para» o lo pida de otra forma.

## La regla principal

No te detengas a preguntar. Si algo depende del usuario, anótalo en «Espera una decisión del usuario» de [PENDIENTES.md](PENDIENTES.md) y sigue con lo siguiente que no dependa de ello.

## Al empezar

1. Confirma que estás en `neutron`, actualizada y sin cambios ajenos a medias.
2. Lee los pendientes y la última entrada de la bitácora.
3. Mira la salud del PC.
4. Crea las dos alarmas. Comprueba antes con `CronList` que no existan.
5. Anota el inicio en la bitácora.

## Alarmas

| Alarma | Expresión | Para qué |
|---|---|---|
| Revisión | `7,37 * * * *` | Cada 30 minutos: salud del PC, procesos en marcha y qué falta |
| Regreso | `13 */5 * * *` | Cada 5 horas: retomar cuando se renuevan los tokens |

Se crean con `CronCreate` y se borran con `CronDelete` al terminar.

Texto de la revisión:

> Modo nocturno, revisión: sigue docs/MODO-NOCTURNO.md. Mira la salud del PC y los procesos en marcha. Si hay trabajo a medias, continúalo. Si no, toma el siguiente pendiente o haz una ronda de mejora.

Texto del regreso:

> Modo nocturno, regreso: los tokens pueden haberse renovado. Lee la última entrada de docs/BITACORA.md y docs/PENDIENTES.md, revisa git status y retoma donde quedó.

Lo que hay que saber de ellas:

- Solo suenan si la sesión está abierta y sin trabajar. No despiertan un PC suspendido.
- Pueden sonar tarde: hasta 15 minutos la de revisión y hasta 30 la de regreso.
- La de regreso va por horas del reloj, así que entre las 20:13 y las 00:13 pasan 4 horas. No conoce la hora exacta en que se renuevan los tokens; la de revisión cubre esa diferencia.
- Desaparecen al cerrar la sesión y, en todo caso, a los 30 días. Para que sobrevivan a un reinicio se crean con `durable: true`, si el usuario lo pide.

## Salud del PC

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/salud-pc.ps1
```

El script solo lee. Muestra procesador, memoria, discos y los procesos que más memoria usan.

| Estado | Señal | Qué hacer |
|---|---|---|
| Bien | Más de 2 GB de memoria libre y procesador por debajo del 80 % | Trabajo normal |
| Cargado | Entre 1 y 2 GB libres, o procesador por encima del 80 % | Una tarea pesada a la vez; Vitest con `--maxWorkers=2` |
| Crítico | Menos de 1 GB de memoria o menos de 5 GB en disco | Nada pesado: leer, documentar y revisar código |

Cierra solo los procesos que tú iniciaste. Los demás son del usuario, aunque consuman mucho. No borres archivos para ganar espacio; anótalo.

## Cada revisión

1. Salud del PC.
2. ¿Hay algo mío en marcha? Si avanza, no lo dupliques. Si está atascado, averigua por qué.
3. ¿Quedó algo a medias? Termínalo antes de empezar otra cosa.
4. ¿Falló el CI del último push? Arréglalo primero.
5. Si no hay nada, toma el siguiente trabajo.

## Qué trabajo tomar

1. Lo que pidió el usuario.
2. Errores o pruebas rotas.
3. Pendientes de prioridad alta, media y baja que no esperen una decisión.
4. Una ronda de mejora.

### Ronda de mejora

Vuelve sobre lo que el usuario pidió para perfeccionarlo, o sobre algo encontrado por el camino:

1. Elige una sola zona.
2. Busca errores, casos límite, pantallas poco claras o pruebas que falten.
3. Corrige lo que puedas demostrar. Si es una idea o cambia cómo se comporta la app, anótala.
4. Comprueba, registra y sube.

Si dos rondas seguidas no encuentran nada útil, espera a la siguiente alarma. No hagas cambios solo para estar ocupado.

## Cada bloque de trabajo

1. Cambio pequeño y con un solo propósito.
2. Comprobaciones de [CLAUDE.md](../CLAUDE.md#cómo-comprobar-un-cambio).
3. Bitácora y pendientes al día.
4. Commit y push a `neutron`.

Si una comprobación falla y no logras arreglarla en tres intentos, guarda lo aprendido en pendientes, deshaz solo tu cambio y sigue con otra cosa.

## Lo que no se hace sin el usuario

- Subir a `main`, hacer merge, forzar un push o reescribir el historial.
- Publicar una versión: nada de `[apk]` ni `[apk-test]`.
- Borrar datos, archivos del usuario o ramas.
- Gastar dinero, crear cuentas o escribir a otras personas.
- Cambiar secretos, la firma del APK, Vercel o la base de datos.
- Instalar programas en el PC.

## Al terminar

1. Deja `neutron` subida y sin cambios sueltos.
2. Borra las alarmas y detén lo que iniciaste.
3. Escribe el cierre en la bitácora: qué quedó hecho, qué se comprobó, qué falló y qué decisiones esperan.
