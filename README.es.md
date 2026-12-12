# Automatic Lights

[English](README.md) · [Polski](README.pl.md) · [Deutsch](README.de.md) · **Español**

[![Añadir el repositorio de aplicaciones a My Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fbuuuudzik%2FHA-Automatic-Lights)

[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/buuuudzik)

**Iluminación automática con decisiones que puedes revisar.** Automatic Lights es un complemento de Home Assistant que controla las luces según el movimiento, la presencia, las puertas y la luz diurna. Cada zona tiene sus propias reglas. En el panel puedes ver los avisos de los sensores, cuándo debería apagarse una luz y qué condición bloqueó un comando.

![Vista de zona con presencia, estado de la luz y último comando](screenshots/zones.png)

## Qué puedes automatizar

| Escenario | Cómo funciona |
| --- | --- |
| **Luz al abrir una puerta** | Un contacto enciende la luz. Configura un tiempo de espera o usa cero segundos con una entidad `disabled` independiente para apagarla al cerrar. |
| **Luz tenue junto a otra más potente** | La luz tenue se enciende durante el día si la potente está apagada. Cuando la potente se enciende, la tenue conserva su estado y sigue disponible el control manual. |
| **Iluminación nocturna suave** | El movimiento enciende la luz al anochecer. Puedes usar más brillo por la tarde y menos durante la noche. |
| **Encendido manual y apagado automático** | Enciende la luz a mano. La automatización puede apagarla cuando termine la presencia y venza el tiempo de espera. |
| **Presencia compartida** | Un sensor de una zona puede mantener encendida otra zona. Cada salida puede usar un modo de control distinto. |

## Primeros pasos

1. Pulsa **Añadir repositorio de aplicaciones** y confirma en Home Assistant.
2. Instala **Automatic Lights** desde la tienda de aplicaciones, iníciala y abre la interfaz web.
3. En **Guía**, elige un escenario y pulsa **Crear zona desde el ejemplo**. Sustituye los identificadores de luces y sensores, revisa las reglas y guarda la zona.
4. Activa la automatización en **Ajustes** y prueba una zona. Si migras desde Node-RED, detén el flujo anterior que controla esas luces antes de activar el complemento.

En una instalación nueva o después de restaurar una configuración, la automatización empieza en pausa. El panel y la guía están disponibles en español, inglés, polaco y alemán. Por defecto, el panel usa el idioma de Home Assistant.

### Guía y ejemplos

La guía explica la configuración, las pruebas y el diagnóstico. Incluye ocho escenarios con instrucciones y una prueba. Crear una zona desde un ejemplo abre un borrador junto a las zonas existentes. En **Ajustes** puedes descargar o restaurar la configuración y el historial de simulación, e importar una configuración de Node-RED. Una importación completa sustituye la configuración actual.

![Guía con escenarios y botones para crear borradores de zona](screenshots/guide.png)

## Control y diagnóstico

En **Dashboard** puedes ver todas las zonas y encender o apagar luces a mano. Abre **Cambiar** en una zona para pausar su automatización o cambiar el tiempo de espera. Los filtros ayudan a localizar las luces encendidas o no disponibles. El control manual sigue disponible con la automatización en pausa.

![Dashboard con el estado de las luces, la automatización y los tiempos de espera actuales](screenshots/quick.png)

En **Zonas**, consulta la última decisión, las lecturas de sensores y los bloqueos. El historial de zona muestra las últimas 50 decisiones, órdenes manuales y errores desde el inicio. En el editor puedes configurar por luz el modo de control, el color y los horarios. Las reglas avanzadas, como los bloqueos de sensores, están en el JSON completo de la zona.

![Editor de zona con controles de luz, ajustes de color y brillo y un grupo de sensores](screenshots/editor.png)

La entidad `duration` tiene prioridad sobre el ajuste de zona y el valor global. Con una entidad `disabled` configurada, `0` significa **sin tiempo de espera**. Sin ella, `0` pausa la automatización de la zona.

## Horario de salidas

En **Horario** puedes mantener encendidas o apagadas luces, interruptores y ayudantes booleanos. Selecciona los días de la semana y, opcionalmente, las horas y fechas. Si dejas ambas horas vacías, la regla se aplica todo el día. Se usa la zona horaria de Home Assistant y los intervalos nocturnos se asignan al día en que empiezan.

Se aplica la última regla que coincida. Para apagar al acabar una franja de encendido, coloca una regla de apagado de día completo por encima de la regla de encendido. Si no coincide ninguna regla, se recupera el control habitual. Al pausar la automatización también se pausa el horario. La copia de configuración incluye el horario.

## Simulación de presencia

Elige las zonas que quieres grabar. El complemento guarda localmente los encendidos y apagados durante un máximo de 14 días. Después de registrar un ciclo completo de un día anterior, puedes reproducir las horas originales o variar el plan diario hasta diez minutos. Inicia la simulación desde el panel o con una entidad como `input_boolean.simulacion_presencia`.

Una entidad de ausencia opcional permite esperar a que la casa esté vacía, por ejemplo cuando su estado es `not_home`. El gráfico muestra la iluminación registrada, las acciones programadas y los cambios confirmados de la simulación. Elige un día, filtra zonas o excluye una zona temporalmente de la reproducción mientras sigues grabando sus cambios. Empieza por luces que también se usan sin movimiento, como las del salón.

![Gráfico del historial de iluminación con filtros y acciones confirmadas de la simulación](screenshots/simulation.png)

## Tarjetas para el panel de Home Assistant

1. En **Widgets**, instala los archivos de las tarjetas y la integración.
2. Pulsa **Añadir a configuration.yaml** o escribe `automatic_lights:` en el nivel principal del archivo. Reinicia Home Assistant. Las cuentas estándar ven las zonas con luces para las que tienen permiso de lectura. Los administradores pueden consultar el diagnóstico completo.
3. Añade las URL indicadas de **Recursos** como módulos JavaScript. Después, pega el YAML generado por el panel o usa uno de los ejemplos siguientes.

La **tarjeta de simulación de presencia** muestra el estado, el día de origen y el próximo cambio. Los administradores pueden activar y desactivar la simulación. Tras actualizar, revisa el estado en la pestaña de tarjetas. Reinicia Home Assistant Core si se indica que falta cargar la integración.

```yaml
type: custom:automatic-lights-simulation
```

![Vista previa de los widgets de zona, vista general y simulación de presencia](screenshots/cards.png)

La **vista general de zonas** muestra estados, filtros y datos de diagnóstico. Puedes limitar la altura con `max_height` en píxeles.

```yaml
type: custom:automatic-lights
max_height: 600
```

La **tarjeta de zona** permite controlar una luz o todas las salidas. Omite `zone_id` y `light_entity` para mostrar todas las zonas con un buscador.

```yaml
type: custom:automatic-light-zone
zone_id: zone.przedpokoj
```

Añade `mini: true` a la tarjeta de zona o de sistema. Cada fila muestra el nombre de la zona, hasta dos luces o interruptores, el bloqueo y el tiempo de encendido. Pulsa el tiempo para abrir su selector en un diálogo.

Añade `show-output-names: true` junto a `mini: true` para mostrar etiquetas debajo de los iconos de luces e interruptores.

En dispositivos principalmente táctiles, `scrollbar: true` muestra una barra arrastrable si el contenido no cabe. Deslizar sobre el contenido desplaza el panel. Ajusta la altura con `max_height`. La barra táctil usa 320 px por defecto. En escritorio se conserva el desplazamiento nativo.

El complemento instala los archivos nuevos al arrancar. Al recargar el panel, las tarjetas se actualizan con las mismas URL. Si aún usas URL con `?v=…`, sustitúyelas una vez por las direcciones fijas de **Widgets** y vuelve a cargar el panel.

## Archivos de ejemplo y desarrollo local

- [Entrada](automatic_lights/examples/basic.json) — movimiento, contacto de puerta y dos perfiles de brillo.
- [Cocina y comedor](automatic_lights/examples/shared-presence.json) — presencia compartida y varias salidas.

Puedes iniciar el panel local con Node.js 24:

```sh
cd automatic_lights
npm ci
npm run build
AUTOMATIC_LIGHTS_DEV=1 node server.mjs
```

El panel local está disponible en `http://127.0.0.1:8099`. Usa `AUTOMATIC_LIGHTS_CORE` y `SUPERVISOR_TOKEN` para conectar una instancia de pruebas. El complemento de Home Assistant usa Ingress y una conexión WebSocket. El motor se basa en Automatic Lights 1.42 para Node-RED.
