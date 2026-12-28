# Silk Reader

**Sal de tu burbuja. Lee con la suavidad de la seda.**

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · **[Español](README.es.md)** · [العربية](README.ar.md) · [Português](README.pt.md) · [हिन्दी](README.hi.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [한국어](README.ko.md) · [Türkçe](README.tr.md) · [فارسی](README.fa.md) · [Français](README.fr.md) · [Deutsch](README.de.md)

Silk Reader es un lector que puedes alojar en tu propio equipo. Suscríbete a cuentas de X, canales de YouTube y pódcasts de Xiaoyuzhou. Silk comprueba periódicamente si hay novedades.

https://github.com/user-attachments/assets/b0d1e97e-9509-4661-8b03-1f695f581b32

[▶ Ver la demostración en inglés · 2 min](assets/demo.en.mp4)

- **Empieza por lo mejor valorado.** Filtra las publicaciones sin leer de las últimas 24 horas, muestra solo las que tengan de 6 a 10 puntos y ordénalas de mayor a menor puntuación. Silk las marca como leídas a medida que avanzas para que no tengas que repasarlas.
- **Elige por categoría.** De camino al trabajo, selecciona «IA» para ver las últimas noticias en X. En el gimnasio, cambia a «Finanzas» para ver vídeos largos de YouTube.
- **Sigue la conversación.** Cambia a «Citas» para leer la publicación original junto con las respuestas. Traduce el texto en la propia publicación y consulta tus dudas con la IA.
- **Guarda contenido para después.** Si no tienes tiempo de ver un vídeo, añádelo a «Leer más tarde». Busca artículos en tus favoritos por palabra clave.

**La interfaz y las traducciones admiten 15 idiomas.** Puedes elegirlos por separado. Al instalar Silk por primera vez, se utiliza el idioma del navegador si está disponible. En caso contrario, se usa el inglés. Después puedes cambiarlos en «Ajustes → Sistema».

<details>
<summary>Ver todos los idiomas disponibles</summary>

Chino simplificado, inglés, japonés, coreano, francés, alemán, español, portugués, árabe, persa, turco, hindi, indonesio, vietnamita y tailandés.

</details>

![Cronología de escritorio con filtros de lectura, puntuación y fecha, y categorías a la izquierda](assets/desktop.en.png)

<details>
<summary>Ver la cronología en el móvil (ambas capturas usan datos de ejemplo)</summary>

<img src="assets/mobile.en.png" width="340" alt="Cronología de una sola columna con filtro de categorías en el móvil">

</details>

## Arquitectura

![Los recopiladores de X, YouTube y Xiaoyuzhou envían las novedades a Silk Server para mostrarlas en una sola cronología en el navegador. Pueden ejecutarse en el mismo equipo que el servidor o en otros equipos, incluso en ubicaciones diferentes.](assets/architecture.svg)

Cada recopilador consulta su plataforma. El servidor guarda las publicaciones y su estado de lectura en SQLite. Puedes elegir un modelo distinto para cada tarea de clasificación, puntuación, traducción y consultas. Al reproducir audio o vídeo, el navegador accede al servicio multimedia.

## Instalación

Primero inicia **Silk Server**. Crea una instancia en el navegador, descarga su configuración y úsala para iniciar el **recopilador**. Basta con conectar una plataforma para empezar a leer.

![Tras iniciar el servidor, conecta un modelo, confirma las categorías y añade una instancia. Inicia el recopilador en el mismo equipo o en otro. Una vez conectado, añade suscripciones e inicia la primera recopilación.](assets/install.svg)

Necesitas Node.js 24 y un intérprete de comandos POSIX. Puedes usar una suscripción a ChatGPT o la API oficial de OpenAI o DeepSeek. Las plataformas y los proveedores de modelos pueden cobrar por sus servicios. Antes de instalar, lee la sección «Datos y privacidad» y el [aviso de privacidad](PRIVACY.md).

<details>
<summary>Instrucciones de instalación para copiar en tu asistente de programación</summary>

> Descarga el paquete oficial de Silk Reader desde la página Releases de https://github.com/guanyum/silkreader y verifica la suma SHA-256. Si no hay una versión oficial, detente y avísame. Conserva los datos existentes e inicia el servidor solo en local. Dame la dirección de configuración inicial y espera a que verifique el modelo, confirme las categorías, cree la instancia y descargue la configuración. Inicia el recopilador en el equipo que elija y ayúdame a comprobar la conexión de la instancia y el resultado de la primera recopilación. Yo introduciré las claves y los datos de autorización.

</details>

### Inicia el servidor

Descarga [Silk Reader v0.9.1 · silkreader-0.9.1.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.1/silkreader-0.9.1.tar.gz) y compara la suma SHA-256 del archivo con la que figura en la [página de versiones](https://github.com/guanyum/silkreader/releases). El paquete incluye los tres recopiladores y las dependencias necesarias para ejecutarlos.

En la carpeta de descargas, ejecuta estos comandos.

```sh
tar -xzf silkreader-0.9.1.tar.gz
cd silkreader-0.9.1
./start.sh
```

Deja el terminal abierto. En el navegador del mismo equipo, abre la dirección que aparece en el terminal, por defecto `http://127.0.0.1:3000`. El asistente inicial no requiere iniciar sesión. No lo expongas directamente a Internet.

### Paso 1 · Conectar un modelo de IA

Selecciona por separado el idioma de la interfaz y el idioma de destino de las traducciones. Si usas una suscripción a ChatGPT, sigue los pasos de autorización y pega la URL de retorno completa. Si usas la API oficial de OpenAI o DeepSeek, introduce la clave API correspondiente. Pulsa «Verificar conexión».

<img src="assets/setup.png" width="350" alt="Primer paso del asistente inicial de cuatro pasos para elegir los idiomas y el modelo de IA">

### Paso 2 · Confirmar categorías de lectura

Puedes usar las categorías sugeridas o cambiarles el nombre, reordenarlas, añadirlas o eliminarlas. Por ejemplo, cambia «Inversión» por «Finanzas». Pulsa «Confirmar categorías».

### Paso 3 · Suscribirse a la primera fuente

**Primero crea una instancia.** Pulsa «Añadir instancia», elige la plataforma y el equipo de instalación e introduce la dirección del servidor accesible desde el recopilador.

- **A · En el equipo del servidor.** Usa la dirección local que muestra el terminal.
- **B · En otro dispositivo.** Configura primero un acceso HTTPS restringido al servidor mediante una red privada o una VPN. Introduce la dirección HTTPS accesible desde el equipo del recopilador. El recopilador de X también necesita compatibilidad con WebSocket seguro (WSS).

<img src="assets/instance.png" width="350" alt="Creación de una instancia de YouTube con selección del equipo y dirección del servidor">

Pulsa «Crear instancia y obtener configuración» → «Descargar configuración de la instancia». Cada instancia tiene su propio archivo. Conserva la dirección del servidor y el token y completa los datos de la plataforma elegida.

| Plataforma | Antes de iniciar el recopilador |
| --- | --- |
| X | Conserva la configuración descargada. Autoriza el acceso cuando la instancia esté en línea. |
| YouTube | Rellena `COLLECTOR_YOUTUBE_API_KEY`. Para sincronizar las suscripciones de la cuenta también necesitas [acceso de solo lectura](YOUTUBE.md). Instalar Python 3 ayuda a identificar los Shorts. |
| Xiaoyuzhou | Puedes añadir pódcasts manualmente sin iniciar sesión. Para sincronizar las suscripciones por código QR, quita el `#` al principio de la línea `COLLECTOR_XYZ_CHROMIUM_PATH` e indica la ruta del ejecutable de Chrome o Chromium. |

**A continuación, inicia el recopilador.** Sigue la opción A o B según el equipo elegido. Los ejemplos usan YouTube. Sustituye `silk-youtube-api-4.env` por el nombre del archivo descargado y elige la carpeta de tu plataforma.

| Plataforma | A · Nombre del archivo en el mismo equipo | B · Carpeta en el equipo del recopilador |
| --- | --- | --- |
| X | `x-api.env` | `collector-x-api/` |
| YouTube | `youtube-api.env` | `collector-youtube-api/` |
| Xiaoyuzhou | `xyz.env` | `collector-xyz/` |

#### A · En el equipo del servidor

El lanzador lee un archivo de configuración local por plataforma. Abre otra terminal y usa el nombre de la columna A. Si definiste `SILK_DATA_DIR` al iniciar el servidor, asigna la misma ruta absoluta en esta terminal. Si aparece `EEXIST`, el archivo existente sigue intacto. Comprueba a qué instancia pertenece antes de continuar.

```sh
data="${SILK_DATA_DIR:-$HOME/.local/share/silkreader}"
node -e '
  const fs = require("node:fs")
  const [source, target] = process.argv.slice(1)
  const config = fs.readFileSync(source)
  fs.mkdirSync(require("node:path").dirname(target), { recursive: true, mode: 0o700 })
  fs.writeFileSync(target, config, { flag: "wx", mode: 0o600 })
' "$HOME/Downloads/silk-youtube-api-4.env" "$data/youtube-api.env"
```

En el terminal del servidor, pulsa Ctrl+C y vuelve a ejecutar `./start.sh`. Actualiza la página del asistente. Si hay un error de configuración, el script lo indica en el terminal y omite solo el recopilador afectado. El servidor y los demás recopiladores bien configurados se inician con normalidad. Corrige la configuración, pulsa Ctrl+C y vuelve a ejecutar `./start.sh`.

Mientras el script esté en ejecución, reiniciará automáticamente cualquier recopilador de YouTube o Xiaoyuzhou que se cierre. Si se cierra varias veces seguidas, la espera entre intentos aumenta hasta un máximo de 60 segundos. Al pulsar Ctrl+C se cancelan los reintentos pendientes.

#### B · En otro dispositivo

Deja el servidor en marcha en el equipo original. En el equipo del recopilador, instala Node.js 24 y descomprime el paquete de la misma versión. Transfiere el archivo de configuración de forma segura y guárdalo en la carpeta de la columna B sin cambiarle el nombre. Si usas varias instancias de una misma plataforma, descomprime cada una en una carpeta distinta para mantener sus datos separados.

En el equipo del recopilador, entra en la carpeta de Silk Reader que acabas de descomprimir y ejecuta estos comandos.

```sh
cd collector-youtube-api
chmod 600 silk-youtube-api-4.env
node --env-file=silk-youtube-api-4.env service.mjs
```

Deja abierto este terminal. En este equipo basta con ejecutar el recopilador elegido. No hace falta iniciar otro servidor.

#### Añadir suscripciones cuando la instancia esté en línea

Vuelve al paso 3 en el navegador y configura la plataforma.

- **X** · Pulsa «Configurar aplicación de X», autoriza tu propia aplicación de X con OAuth 2.0 y elige las cuentas que sigues, una lista o un autor.
- **YouTube** · Añade un canal y selecciona su categoría o usa las suscripciones de la cuenta autorizada.
- **Xiaoyuzhou** · Añade un pódcast o escanea el código QR para sincronizar las suscripciones de la cuenta.

Activa al menos una suscripción y pulsa «Confirmar fuentes».

### Paso 4 · Iniciar primera recopilación

Revisa el modelo, las categorías y las fuentes y pulsa «Iniciar primera recopilación». Cuando se haya comprobado correctamente al menos una suscripción, pulsa «Entrar en Silk». Puedes consultar el resultado en «Registro» aunque no haya novedades.

<details>
<summary>Opcional · Leer desde el móvil a distancia con Cloudflare Tunnel y Zero Trust</summary>

Si solo lees en el equipo local, omite esta sección. Para el acceso remoto, **Access verifica tu identidad y Tunnel reenvía las solicitudes**. El navegador utiliza un dominio público. El servidor sigue escuchando únicamente en la dirección local, sin exponer el puerto 3000 a Internet.

1. **Restringe primero el acceso.** En Cloudflare Zero Trust, abre «Access controls → Applications» y crea una [aplicación autoalojada](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/). Elige un subdominio dedicado gestionado por Cloudflare, por ejemplo `silk.example.com`. Deja la ruta vacía para proteger todo el sitio. Añade una política Allow que solo admita tu dirección de correo. Puedes iniciar sesión con un [código de un solo uso por correo](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/).
2. **Conecta el equipo local.** En «Networking → Tunnels», [crea un túnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/) y sigue las indicaciones para ejecutar `cloudflared` en el equipo del servidor. En «Routes → Add route → Published application», dirige el mismo dominio a `http://127.0.0.1:3000` con el puerto que indica el script de inicio. Activa **Protect with Access** y selecciona la aplicación del paso anterior.
3. **Comprueba quién puede acceder.** En una ventana privada del móvil, abre la página de inicio y `/api/version`. Ambas deben pedir autenticación o denegar el acceso si no has iniciado sesión. Inicia sesión con el correo autorizado y comprueba que puedes abrir la cronología. Si ves contenido sin identificarte, desactiva la ruta y revisa la política de Access.

**Los recopiladores conservan su dirección de conexión.** Usa la dirección local en el mismo equipo o la dirección HTTPS privada en otro equipo. El token de instancia de Silk no sustituye al inicio de sesión en el navegador. Los recopiladores tampoco admiten [tokens de servicio de Access](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/). No abras el acceso a toda la ruta `/api/*` para resolverlo.

</details>

## Datos y privacidad

- **¿Qué se guarda en local?** El equipo donde alojas Silk guarda las suscripciones, publicaciones, metadatos multimedia, estados de lectura, favoritos, traducciones y credenciales. El navegador guarda los filtros y las preferencias de reproducción. No compartas las claves, las URL de retorno de autorización ni la base de datos.
- **¿Qué ocurre al activar el acceso remoto?** Con la configuración anterior, Cloudflare procesa los datos de inicio de sesión y las solicitudes que pasan por el túnel. Protege el token del túnel.
- **¿Qué usos están permitidos?** Accede solo al contenido autorizado. Respeta los derechos de autor, los límites de acceso, la [política de X para desarrolladores](https://docs.x.com/developer-terms/policy) y las [condiciones de Xiaoyuzhou](https://post.xiaoyuzhoufm.com/podcast-agreement/). No uses contenido de X para entrenar modelos fundacionales. Silk utiliza los servicios de la API de YouTube. Al usar estas funciones, aceptas los [Términos del Servicio de YouTube](https://www.youtube.com/t/terms). Consulta la [Política de Privacidad de Google](https://policies.google.com/privacy).
- **¿Cómo detengo la recopilación y elimino los datos?** Pausa la recopilación en «Ajustes → Fuentes» y revoca los permisos en [Google](https://myaccount.google.com/permissions), [X](https://x.com/settings/connected_apps) o la plataforma correspondiente. El historial se conserva hasta que lo elimines. Para borrar por completo una instancia personal, detén primero el servicio y elimina los datos, las credenciales, el almacenamiento del navegador y las copias de seguridad de esa instancia. Si otra persona aloja tu instancia, solicita la eliminación por privado.

La [licencia MIT](LICENSE) solo se aplica al software. Consulta también los [avisos de licencias de terceros](THIRD_PARTY_NOTICES).
