# Silk Reader

[English](README.md) · [简体中文](README.zh-CN.md) · [Français](README.fr.md) · [Español](README.es.md) · [Deutsch](README.de.md)

Sigue las novedades de X, YouTube y Xiaoyuzhou en una misma cronología. Filtra las publicaciones por categoría o puntuación, lee originales y traducciones, mira vídeos, escucha pódcasts y guarda contenido para más tarde.

## Antes de descargar

Silk Reader es un lector independiente que puedes alojar en tu propio equipo. Las plataformas compatibles no están afiliadas al proyecto ni lo patrocinan. Respeta la legislación y los acuerdos de cada plataforma. Accede solo a contenido autorizado con cuentas y credenciales que tengas derecho a usar. No eludas el inicio de sesión, los pagos, las cuotas ni los límites de frecuencia. Evita la recopilación masiva abusiva, la interrupción de servicios, la vigilancia de personas y las vulneraciones de la privacidad. No copies, distribuyas ni vendas contenido sin autorización.

La licencia MIT cubre el software. No otorga derechos sobre datos, contenido, marcas o API de terceros. Quien instala el servicio debe comprobar los permisos y los requisitos de tratamiento de datos. Al usar las funciones de YouTube, aceptas los [Términos del Servicio de YouTube](https://www.youtube.com/t/terms). Antes de descargar, lee la [información sobre privacidad, flujo de datos y revocación de permisos](PRIVACY.md), el [acuerdo para desarrolladores de X](https://docs.x.com/developer-terms/agreement), las [políticas de YouTube para desarrolladores](https://developers.google.com/youtube/terms/developer-policies) y las [condiciones de Xiaoyuzhou](https://post.xiaoyuzhoufm.com/podcast-agreement/).

## Instalación

Comprueba que el SHA-256 del archivo coincide con el de las notas de la versión. Para la primera instalación, usa una carpeta de datos vacía. Si el repositorio es privado, inicia sesión en GitHub con una cuenta que tenga acceso.

**[Descargar Silk Reader v0.9.0 · silkreader-0.9.0.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.0/silkreader-0.9.0.tar.gz)**

[Instalación y cuentas](INSTALL.md) · [Actualización y copias de seguridad](UPGRADE.md) · [Compilar desde el código fuente](INSTALL.md#从源码构建) (guías en chino)

![Cronología de escritorio a dos columnas filtrada por categoría](assets/desktop.png)

<details>
<summary>Ver la cronología en el móvil</summary>

<img src="assets/mobile.png" width="390" alt="Las mismas publicaciones y traducciones en un teléfono">

</details>

Las cuentas, publicaciones e ilustraciones de las capturas son ejemplos.

## Arquitectura

![Los recopiladores envían las novedades de X, YouTube y Xiaoyuzhou a Silk Server. El servidor las guarda en SQLite, consulta los modelos de IA cuando hace falta y muestra una única cronología en el navegador.](assets/architecture.svg)

Los recopiladores y Silk Server pueden ejecutarse en el mismo equipo o en equipos separados, incluso en regiones distintas.

## Primeros pasos

Necesitas Node.js 24 y una clave de API de OpenAI o DeepSeek, o una autorización de ChatGPT. Elige al menos un recopilador. El paquete incluye la aplicación web, el servidor, tres recopiladores y sus dependencias de ejecución. Las plataformas y los proveedores de modelos pueden cobrar por el servicio.

| Fuente | A qué puedes suscribirte | Requisitos |
| --- | --- | --- |
| X API | Cuentas que sigues, listas y autores | Tu propia aplicación de desarrollador de X y autorización OAuth 2.0 |
| YouTube | Canales individuales y suscripciones de tu cuenta | Tu clave de API. Para sincronizar la cuenta necesitas además OAuth de solo lectura. Consulta la [guía de configuración](YOUTUBE.md). |
| Xiaoyuzhou | Programas y suscripciones de tu cuenta | Puedes añadir programas sin iniciar sesión. Para sincronizar, instala Chrome o Chromium y escanea el código QR con tu cuenta. |

```sh
tar -xzf silkreader-0.9.0.tar.gz
cd silkreader-0.9.0
./start.sh
```

Abre la dirección local que aparece en la terminal. Sigue la [guía de instalación](INSTALL.md) para elegir los idiomas, conectar un modelo, confirmar categorías y conectar las instancias necesarias. Activa una fuente e inicia la primera recopilación. De forma predeterminada solo se permite el acceso local. La base de datos se guarda fuera de la carpeta del programa.

En las tareas programadas, el recopilador de X busca por lotes los autores originales que faltan en las republicaciones. Si no se puede consultar un original, se guardan las demás publicaciones. Estas búsquedas pueden consumir cuota adicional de la API. Consulta la [solución de problemas](INSTALL.md#数据与故障排查).

## Idiomas de la interfaz y de las traducciones

Elige ambos idiomas en el primer paso del asistente o en **Ajustes → Sistema**. Las dos opciones admiten inglés, chino simplificado, japonés, español, árabe, portugués, hindi, indonesio, vietnamita, tailandés, coreano, turco, persa, francés y alemán. Las instalaciones nuevas usan el idioma del navegador o el inglés si no es compatible. Las instalaciones existentes conservan las preferencias guardadas o, si no hay ninguna, el chino. Al cambiar el idioma de la interfaz, Silk te pregunta si también quieres cambiar el idioma de destino. Cambiar solo el destino deja la interfaz intacta.

Las traducciones existentes se conservan. Si vuelves a obtener un artículo u ocultas y vuelves a mostrar una traducción cuyo idioma difiere del destino actual, Silk te pregunta si quieres traducir el texto de nuevo. Si rechazas la propuesta, se conserva la versión anterior. Silk guarda una sola traducción por contenido y la sustituye cuando la nueva termina correctamente.

## Funciones

- **Personaliza la cronología.** Suscríbete a las cuentas que sigues en X, a listas o a autores. Filtra por estado de lectura, fecha, puntuación, categoría o tipo de contenido multimedia.
- **Gestiona las suscripciones manuales.** Las páginas de autores, canales y programas solo muestran «Suscrito» si hay una suscripción manual activa. Al cancelarla en Silk, se conservan la sincronización de la cuenta y el contenido recopilado.
- **Asigna categorías predeterminadas** a autores de X, canales de YouTube y programas de Xiaoyuzhou en los ajustes de suscripción. Silk registra los autores de X al guardar sus publicaciones. Pulsa «Suscribirse» para consultar sus novedades periódicamente.
- **Ponte al día con vídeos y pódcasts.** Actualiza un canal de YouTube o un programa de Xiaoyuzhou o recupera contenido anterior. Los vídeos y episodios aparecen en la cronología. Elige todas las fechas para explorar el contenido por fecha de publicación original.
- **Consulta el contexto.** Lee hilos, recupera publicaciones anteriores, traduce texto y pregunta a la IA.
- **Recupera lecturas.** Busca publicaciones recopiladas, organiza los marcadores y revisa el resultado de cada tarea en el registro de recopilación.
- **Comprueba la versión** en **Ajustes → Sistema**. Los paquetes de distribución también muestran el commit de compilación.

## Colaborar

Usa la rama `feature` o `feature/<nombre>` que indique el responsable del proyecto. [Compila desde el código fuente](INSTALL.md#从源码构建) y ejecuta las pruebas. Dirige tu pull request a esa rama e incluye los pasos de verificación. Deja que la herramienta de sincronización actualice `.silk/sync.json`. Tras validar la versión, el responsable la integra en `main` y crea la etiqueta de publicación.

Silk Reader se distribuye con la [licencia MIT](LICENSE). Consulta las licencias y atribuciones de los componentes incluidos en [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
