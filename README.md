# ST Group Respond Manager

Mod independiente para hacer más directo el manejo de respuestas en chats grupales de
SillyTavern sin reemplazar su sistema de generación ni su estado de grupos.

## Funciones

Los tres modos son independientes y se pueden combinar.

### Menú desplegable

- Añade una cabecera compacta a la ventana flotante nativa de miembros.
- Permite plegar y desplegar el menú conservando su arrastre, cierre y redimensionamiento.
- Muestra el nombre del grupo activo.
- Puede abrir el contenido hacia abajo o hacia arriba.
- Incluye **Clickless**: con mouse, se abre al pasar el puntero y se cierra al retirarlo.
- En pantallas táctiles, Clickless conserva el botón para evitar bloquear el menú.

### Menú rápido de respuestas

Rediseña únicamente la lista de la ventana flotante. Mantiene las acciones vanilla de
SillyTavern para responder y activar o silenciar miembros.

Incluye tres diseños:

1. **Tarjeta con imagen y nombre**: retrato de fondo, nombre y botones grandes para responder
   o silenciar.
2. **Retratos compactos**: cuadrícula de imágenes pequeñas. Pulsar una tarjeta pide la
   respuesta del personaje; el botón de mute permanece accesible.
3. **Lista de nombres**: listado mínimo. Pulsar un nombre pide la respuesta del personaje.

### OrderClick

Cuando están activos Visual Novel y Character Expressions, permite pulsar el sprite de un
miembro del grupo para pedirle una respuesta. Arrastrar el sprite no activa una generación.

## Compatibilidad vanilla

Las órdenes de respuesta usan `SillyTavern.getContext().generate('normal', { force_chid })`,
la misma función y el mismo identificador de personaje que utiliza el botón nativo **Speak**.
El menú rápido conserva y delega el muteo a los controles originales de SillyTavern.

La extensión no cambia la estrategia de activación, el orden del grupo, sus tarjetas, sus
prompts ni el contenido del chat.

## Instalación

### Desde una URL de Git

1. Abre SillyTavern.
2. Ve a `Extensions > Install extension`.
3. Introduce la URL del repositorio.
4. Instala la extensión y recarga la interfaz.

### Instalación manual

Copia esta carpeta dentro del directorio de extensiones de terceros de SillyTavern y recarga
la interfaz.

## Ajustes

Abre `Extensions > ST Group Respond Manager`. Los cambios se aplican en vivo y se guardan en
los ajustes de la extensión.

Configuración disponible:

- **Activar menú desplegable**
  - Dirección: hacia abajo o hacia arriba.
  - Clickless.
- **Reemplazar lista por menú rápido**
  - Tarjeta con imagen y nombre.
  - Retratos compactos.
  - Lista de nombres.
- **OrderClick**.

## Migración

Se conservan los ajustes de la versión 1.x. La primera ejecución también intenta importar el
estado compatible que pudiera existir en `st-breathing-idle`. Después se usa exclusivamente
la clave `st-group-respond-manager`.

La extensión no depende de ST Breathing Idle ni modifica sus sprites o animaciones.

## Comprobaciones recomendadas

- Probar ambas direcciones después de mover y redimensionar la ventana.
- Probar Clickless con mouse y el botón en una pantalla táctil.
- Cambiar entre los tres diseños con la ventana abierta.
- Responder y mutear desde cada diseño.
- Pulsar y arrastrar sprites en Visual Novel con OrderClick activo.
- Cerrar, reabrir y recargar SillyTavern con cada modo habilitado.

## Licencia

AGPL-3.0
