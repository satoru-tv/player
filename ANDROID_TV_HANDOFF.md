# Traspaso: Satoru Player → Android TV nativo

## Estado comprobado

- Repositorio: https://github.com/satoru-tv/player
- Rama: `main`.
- Demo web pública: https://satoru-player-lab.brayhandeaza7.chatgpt.site
- Versión web de referencia: commit `5eb31d33454380c28a37fa928c169b383b80edb5`.
- La versión web está implementada. **Todavía no hay proyecto Android, módulos Gradle ni APK**. No presentar el modo TV web como una aplicación Android nativa.
- El usuario tiene Android Studio y usará **un emulador Android TV en su computadora local**. El entorno cloud no tiene acceso automático a ese emulador.
- La siguiente conversación debe trabajar desde el clon local para poder compilar, instalar y probar en ese emulador.

## Objetivo inmediato

Empezar una implementación nativa de Android TV con Kotlin y Android Media3/ExoPlayer, reutilizando el contrato JSON y reproduciendo el diseño del reproductor web. Crear una biblioteca reutilizable y una aplicación demo, por ejemplo dentro de `android/`. Revisar las versiones estables compatibles con el Android Studio/SDK del usuario antes de fijarlas.

No envolver la web en un iframe/WebView como sustituto de la versión nativa. No crear varios reproductores o pantallas demo por tipo de fuente: **un reproductor adaptable a un JSON**. Mantener la implementación web como referencia funcional y visual.

## Archivos de referencia

- `src/player.ts`: controles, estado, navegación con mando, pistas, servidores, episodios y carga de fuente.
- `src/player.css`: diseño monocromático y estados de foco/hover.
- `src/config.ts`: contrato JSON y validación; mantiene compatibilidad con formatos antiguos.
- `public/config/player.json`: configuración real de ejemplo.
- `src/previews.ts`, `src/preview.worker.ts`, `src/vtt.ts`: miniaturas, VTT/sprites, generación y caché web.
- `demo/main.ts`, `demo/style.css`: página demo y editor JSON; no forman parte obligatoria de la interfaz nativa.
- `tests/player.spec.ts`: pruebas web de comportamiento. No certifican hardware Android TV.
- `README.md`: integración y límites de formatos, miniaturas y configuración.

## Diseño que debe conservarse

- Video de fondo, controles blancos/grises, sin colores de acento.
- Arriba: volver, logo de la película o título opcional de respaldo, metadatos con fondo y borde (año, duración, clasificación y avisos), agregar a mi lista opcional, servidores, aspecto y ajustes.
- El logo es una URL. El poster es un backdrop y permanece hasta la primera reproducción real. Pausar después no debe volver a mostrarlo.
- `startTime`, en segundos, permite continuar desde una posición suministrada por la aplicación. No hay persistencia automática de historial.
- Play/Pausa central; episodio anterior/siguiente únicamente si se suministran, de manera independiente. Una película no debe mostrar navegación de serie.
- Abajo: miniaturas, progreso, Idioma y subtítulos, Calidad y fullscreen cuando corresponda.
- Calidad se oculta cuando no hay al menos dos variantes reales seleccionables. Los metadatos escritos en JSON no crean variantes.
- Frames ocultos antes de la primera reproducción; pueden prepararse en segundo plano. Después permanecen disponibles al pausar.
- Mantener los frames en modo navegador también; el usuario descartó ocultarlos allí.

## Contrato JSON moderno

Los datos generales están arriba. `servers` es una lista de URLs reproducibles: inicia con el primero. **No pedir simultáneamente un `source` duplicado**. Los formatos antiguos se aceptan en la web solo por compatibilidad.

```json
{
  "kind": "movie",
  "tv": true,
  "watchlist": true,
  "title": "Película",
  "logo": "https://cdn.example/logo.png",
  "poster": "https://cdn.example/backdrop.jpg",
  "year": 2026,
  "startTime": 0,
  "metadata": ["2h 10m", "R"],
  "contentWarnings": ["Violencia", "Lenguaje explícito"],
  "servers": [
    {
      "label": "Principal",
      "src": "https://cdn.example/movie.mkv",
      "type": "mkv",
      "metadata": ["1080p"],
      "thumbnailVtt": "https://cdn.example/previews.vtt"
    }
  ]
}
```

`logo`, título, poster, metadatos, avisos, miniaturas y navegación son opcionales. Los datos técnicos de cada servidor aparecen en su menú, no como un badge automático de MKV en el encabezado. Cambiar de servidor conserva la presentación general. Para series, consultar `series.previous`, `series.next` o `series.episodes/index` en `src/config.ts`; no combinar ambas formas de navegación.

Resolver URLs relativas de imágenes, pistas y fuentes con una base explícita para Android: las rutas `/branding/...` del ejemplo web son relativas a la web, no archivos locales del dispositivo. Las URLs externas de películas pueden expirar o dejar de ser accesibles: disponer de medios de prueba conocidos.

## Motor y pistas nativas

- Usar Media3 para detectar los tracks internos de MKV/MP4 y de streams HLS/DASH compatibles, sus idiomas y las variantes de calidad.
- Seleccionar pistas reales mediante los grupos/índices de Media3; no fabricar idiomas en JSON ni usar el nombre del archivo para inferirlos.
- Mostrar nombres como `Español` e `Inglés`, sin repetir idioma/label ni añadir “Track 1”. Si falta el idioma, no inventarlo.
- Subtítulos: una opción por idioma, priorizando la pista completa frente a forced/mínimos cuando los metadatos lo indiquen. Comprobar que la selección de la interfaz activa la pista correcta.
- Permitir subtítulos externos opcionales además de los internos compatibles.
- Distinguir detección de reproducción: encontrar DTS/HEVC u otro track no garantiza que el emulador o una TV pueda decodificarlo. Probar los formatos disponibles y mostrar fallos recuperables.

## Mando, foco y controles

- Flechas para navegar; OK/Enter para activar; Atrás cierra primero el menú y devuelve el foco a un control predecible.
- El botón con foco tiene fondo blanco, texto e icono oscuros, sin aro exterior gigante ni aumento de tamaño. Las miniaturas conservan borde blanco.
- En web, todos los botones y opciones usan ese mismo estado blanco al pasar el mouse. Se respetan preferencias de movimiento reducido.
- La barra no recibe foco del mando. Subir desde los controles inferiores va hacia las miniaturas.
- En web, hover muestra el preview sin buscar; clic en barra o frame busca y reproduce. Para TV, seleccionar un frame con OK debe buscar/reproducir.
- Autoocultar controles durante reproducción tras unos 3 segundos sin interacción; conservarlos al pausar, cargar, abrir menús o interactuar con la zona de previews.
- Cerrar un menú al tocar fuera consume esa acción: no debe activar también Play/Pausa por debajo.
- Verificar repetición de teclas, mantener pulsado, recuperación de foco y ciclo de vida Android con un mando/emulador real.

## Miniaturas: comportamiento acordado

- Usar VTT/sprites o imágenes anunciadas por la fuente cuando existan. Media3 no suministra por sí solo una biblioteca automática de miniaturas para cualquier archivo.
- Preparar una ventana pequeña alrededor del punto actual o del hover; no generar la película completa por adelantado.
- Ocho posiciones visibles en desktop/TV de referencia; cuatro en diseños compactos. Los ocho slots deben quedar dentro de la pantalla, sin desplazar media tira fuera de ella.
- Hover web mantiene el tiempo señalado al subir desde la barra hacia el frame, incluida la separación entre ambos. Salir de esa zona devuelve la ventana al tiempo de reproducción sin hacer seek.
- La generación debe funcionar **simultáneamente con la reproducción e independientemente**. No volver a aplicar la solución descartada de generar únicamente al pausar o de hacer esperar Play a las miniaturas.
- La web usa un worker con su propio lector HTTP, memoria FFmpeg y decodificador de software; nunca usa el decodificador principal para generar imágenes.
- En nativo, evaluar una extracción independiente y en segundo plano compatible con las fuentes/dispositivo. No hacer seeks sobre el ExoPlayer principal para sacar miniaturas.
- Reutilizar las imágenes generadas al volver al mismo tiempo. La caché web actual es LRU por fuente, en memoria: hasta 1.024 imágenes o 32 MiB de blobs comprimidos, protegiendo la ventana visible. Se libera al cambiar fuente/destruir y no persiste tras recargar la página.
- Continuar preparando solo la ventana actual mientras el video se reproduce, incluso con controles ocultos. Suspender trabajo innecesario si no está visible o está bufferizando.
- El usuario reportó antes imagen congelada mientras seguía el tiempo/audio durante hover. Las pruebas deben comprobar nuevos frames realmente presentados, no solo que avance el reloj.

## Verificación y arranque web local

```sh
npm ci
npm run dev
npm run build
```

Las pruebas usan Playwright. Instalar Chromium de Playwright localmente con `npx playwright install chromium` y ejecutar `npm test`. La variable `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` solo es necesaria si se quiere usar un Chromium del sistema; no copiar la ruta Linux del cloud como si sirviera en la computadora del usuario.

## Primeros pasos en la siguiente conversación

1. Inspeccionar el clon y leer este documento y el contrato JSON actual.
2. Crear módulos Android de biblioteca y demo, con un motor Media3 reutilizable y un único flujo de configuración JSON.
3. Reproducir una fuente conocida; detectar y cambiar pistas de audio/subtítulos y calidades reales.
4. Construir la interfaz nativa monocromática y probar foco/D-pad en el emulador Android TV local.
5. Implementar miniaturas como tarea independiente, con caché y sin bloquear reproducción.
6. Documentar lo que se compiló, lo que se ejecutó en el emulador y las limitaciones restantes. No afirmar que está probado en una TV física.

## Prompt para continuar

> Estoy trabajando localmente en satoru-tv/player. Lee ANDROID_TV_HANDOFF.md, README.md y src/config.ts. Quiero empezar una biblioteca nativa Android TV con Kotlin y Media3/ExoPlayer, reutilizando el JSON y el diseño del player web. Tengo Android Studio instalado y un emulador Android TV local. No quiero un WebView ni varios reproductores demo. Empieza por una biblioteca y una app demo con reproducción, tracks internos reales y navegación con mando. Conserva los requisitos de diseño y miniaturas documentados, y valida el resultado en mi emulador cuando el entorno local lo permita.
