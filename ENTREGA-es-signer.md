# Entrega: firmante en español (rama `claude/es-signer`)

- Punto de partida: `7522f06757f0d8259c95c6ff93e52d9312c1915a`.
- Código probado: `8ce58459def99f653df910b5709e483ef5212f83`. Lo que sigue en la rama después de ese commit es
  solo este documento y sus capturas.
- Fecha: 29 de diciembre de 2026. Sin PR.

## Veredicto

**Listo para instalar, con una prueba previa en un teléfono real.** El recorrido
completo en español (correo → liga → código → leer → firmar → «ya firmaste»)
funciona en navegador real a 390, 820 y 1440 px, en Chromium y WebKit, y la suite
completa pasa con Caddy y con nginx. Lo que no pude probar aquí está en
[No probado](#no-probado); lo principal es un teléfono físico y tu correo real.

**Conviene instalar pronto**: la versión instalada hoy tiene dos defectos que ve
la gente, encontrados al hacer el recorrido y corregidos aquí:

1. **Al terminar de firmar aparecía un error.** La firma sí se guardaba, pero la
   persona veía «El usuario no existe» y luego una frase de error en francés.
   Ahora ve «Listo, ya firmaste».
2. **El correo final podía traer un PDF vacío.** El servidor descargaba el
   documento de su propia dirección pública para adjuntarlo; detrás de un nginx
   propio, si el contenedor no llega a ese dominio, adjuntaba 0 bytes.
   Reproducido con nginx y TLS (0 bytes) y corregido (19 255 bytes). Si ya
   enviaste documentos con esta instalación, revisa uno de esos correos.

## Qué cambió

**Correos.** Invitación, código, aviso de terminado y copia reenviada en español
de México, de «tú», con el nombre del documento y quién lo manda; también los
avisos a quien envía (firmó, rechazó). Llevan versión de texto, que antes solo
decía «mail». El código no va en el asunto, porque se ve con el teléfono
bloqueado. Ninguno habla de validez legal y todos conservan la liga al código
fuente.

**Página del firmante.** Español por configuración, sin importar el idioma del
teléfono; si la persona elige otro idioma, se respeta. El archivo `es` tenía
frases en francés y en inglés, y mezclaba «usted». Hay mensajes propios para
código incorrecto o vencido, bloqueo, demasiados intentos, documento cancelado,
rechazado o vencido, liga que no sirve, acceso terminado, ya firmado y todavía
no es tu turno.

**Constancia de firma.** Rediseñada en español. Dice en la primera hoja que no es
una certificación oficial y cierra con «Qué acredita y qué no».

**Teléfono.** Botones de 44 px o más, texto al 200 %, se puede ampliar con los
dedos, el campo no queda tapado, la firma no se borra si cambia el alto de la
pantalla y recargar no pierde el paso. Los iconos salían vacíos (dependían de una
fuente que no se incluye); ahora son texto.

**nginx.** Configuración equivalente al Caddy incluido y guía en
[`micrxn-sign/nginx/LEEME.md`](micrxn-sign/nginx/LEEME.md).

## Pruebas

| Prueba | Resultado |
|---|---|
| Suite completa (`run-all.sh`) detrás de Caddy | 171 de 171 |
| Suite completa (`run-all.sh`) detrás de nginx | 171 de 171 |
| Firma digital y contenido de los PDF (`40-verify-pdfs.sh`) | 12 de 12 en cada pila |
| nginx: rutas, métodos, topes, cabeceras y registro (`96-nginx.js`) | 9 de 9 |
| Chromium: dos firmantes en orden, firma dibujada y escrita (390 / 820 / 1440 px) | 26 de 26 / 23 de 23 / 24 de 24 |
| WebKit: dos firmantes en orden, firma dibujada y escrita (390 / 820 / 1440 px) | 26 de 26 / 23 de 23 / 24 de 24 |
| Chromium: rechazo, cancelación y plazo vencido (390 / 820 / 1440 px) | 9 de 9 / 9 de 9 / 9 de 9 |
| WebKit: rechazo, cancelación y plazo vencido (390 / 820 / 1440 px) | 9 de 9 / 9 de 9 / 9 de 9 |
| Chromium: códigos, bloqueo, dos campos e idioma (390 / 820 / 1440 px) | 10 de 10 / 10 de 10 / 10 de 10 |
| WebKit: códigos, bloqueo, dos campos e idioma (390 / 820 / 1440 px) | 10 de 10 / 10 de 10 / 10 de 10 |
| Compose, nginx y TLS con los archivos entregados: firma, correo con adjuntos completos, IP del firmante | 4 de 4 |
| Actualizar y regresar sobre la misma base | 6 de 6 |

Total del recorrido en español: 260 de 260 comprobaciones.

Las dos primeras filas se corrieron **sin** configurar idioma, es decir, con el
comportamiento de quien no cambia nada.

Notas para leer bien estos resultados:

- En Chromium a 390 y 820 px el dedo son eventos táctiles del navegador; en
  WebKit son eventos táctiles simulados, y a 1440 px es ratón.
- El teclado del teléfono se simuló dejando libre media pantalla.
- La respuesta «demasiados intentos» (429) se simuló en la página. El tope real
  del servidor lo prueba la suite.
- Son datos inventados y un servidor de correo local; no salió ningún correo.

## Imágenes, tamaño y memoria

Las dos imágenes se construyen desde el commit probado y llevan ese commit en su
etiqueta. Hubo dos ajustes **solo en mi copia de construcción**, no en la rama:
confiar en el certificado de red de este entorno, y usar `xlsx` 0.18.5 de npm en
lugar de 0.20.3, porque `cdn.sheetjs.com` está bloqueado aquí. Esa biblioteca solo
se usa para importar contactos en administración. En tu equipo se usa la de
siempre, así que tu construcción será la primera con el archivo original.

| | Instalada (7522f06) | Nueva |
|---|---|---|
| Imagen del servidor | 2.62 GB | 2.62 GB |
| Imagen del cliente | 3.34 GB | 3.34 GB |

Memoria medida con la pila de compose recién arrancada y un documento firmado:
servidor 267 MB, cliente 22 MB, MongoDB 203 MB, nginx 6 MB. No medí con carga.

## Base existente y regreso

Probado sobre los mismos volúmenes, con documentos hechos por la versión
instalada:

- Con la nueva, el documento terminado abre por API y por su liga, con los mismos
  bytes; uno a medias se terminó de firmar.
- Al regresar a la instalada, abren tanto los suyos como los hechos con la nueva,
  y uno a medias hecho con la nueva también se terminó de firmar.

No hay migración ni cambios en la estructura de la base.

## Instalación

1. Respalda la base y el volumen de archivos, y anota la etiqueta de las imágenes
   actuales.
2. Trae el commit `8ce58459def99f653df910b5709e483ef5212f83` y pon ese mismo valor en `MICRXN_SIGN_COMMIT`.
3. En `.env`, junto a lo que ya tienes:
   - `MICRXN_SIGN_COMMIT`
   - `MICRXN_LANGUAGE` (recomendado: `es`)
   - `MICRXN_TIMEZONE` (por ejemplo, `America/Mexico_City`)
   - ya existentes, sin cambio: `HOST_URL`, `MONGO_ROOT_PASSWORD`,
     `MONGO_APP_PASSWORD`
4. En `server.env`: `MICRXN_TRUSTED_PROXIES` (con nginx en el mismo equipo y el
   archivo de compose incluido: `10.213.78.1`; otros casos en la guía). Lo demás no
   cambia.
5. `docker compose build`
6. Con nginx: copia `micrxn-sign/nginx/sign.example.org.conf`, cambia dominio y
   certificados, y sigue la guía. Arranca con
   `docker compose -f docker-compose.yml -f docker-compose.nginx.yml up -d`,
   luego `nginx -t` y recarga. Si tu red de Docker ya existe con otra subred, hay
   que recrearla: `down` **sin** `-v` y `up -d`.
   Con el Caddy incluido: `docker compose up -d`.
7. Manda un documento de prueba a tu propio correo y fírmalo desde tu teléfono.

Si no usas compose, las variables son `MICRXN_LANGUAGE`, `MICRXN_TIMEZONE` y
`MICRXN_TRUSTED_PROXIES` en el servidor, y `REACT_APP_DEFAULT_LANGUAGE` en el
cliente.

### Cómo regresar

Pon en `MICRXN_SIGN_COMMIT` el commit anterior
(`7522f06757f0d8259c95c6ff93e52d9312c1915a`) y ejecuta el mismo `up -d`. Si las
imágenes anteriores siguen en el equipo, no hay que construir. Las variables nuevas
pueden quedarse; la versión anterior las ignora. Al regresar vuelven los dos
defectos de arriba.

## Protecciones

No quité ni relajé ninguna: códigos, límites, ligas opacas, puerto interno sin
publicar, firma ligada a la sesión y archivo original inmutable se comprueban en la
suite. Hay dos respuestas que ahora dicen un poco más:

- **Quien tiene una liga válida** se entera, sin código, de que el documento fue
  cancelado o rechazado. Antes pedía un código que nunca llegaba. Una liga
  inventada o vencida recibe la misma negativa de siempre.
- **Quien ya entró con código** a un documento cerrado sabe si fue cancelado o
  rechazado.

Un código incorrecto, uno vencido y un acceso bloqueado siguen recibiendo la misma
respuesta del servidor; la página explica las posibilidades sin afirmar cuál es.
Además, la clave del archivo ya no aparece en la dirección de la página final.

## Decisiones que tomé

- Sin configurar idioma, los correos quedan **idénticos** (comparados texto por
  texto con la versión instalada). Las mejoras de la página aplican siempre.
- Quien abre antes de su turno puede leer el documento, pero no ve el botón de
  firmar. El servidor ya impedía firmar fuera de orden.
- Quité al firmante «Imprimir» y «Eliminar fondo»: el primero llama a una ruta
  que no está publicada y el segundo depende de un sitio externo bloqueado.
- El registro de errores de nginx se descarta para este sitio, porque escribe la
  liga completa. Los fallos se ven como 502 o 504 en el registro de accesos.
- Reescribí el aviso de consentimiento en español sin afirmaciones legales; el
  anterior decía que la firma es «legalmente vinculante». **Que lo revise tu
  abogado.** El texto en inglés no lo toqué.

## No probado

- Un teléfono físico, Safari real de iPhone o el teclado real. WebKit es el motor
  de Safari, pero no es Safari.
- Tu servidor de correo, tu dominio, tu certificado, y cómo se ven los correos en
  Gmail u Outlook.
- Tu base real: usé una creada aquí con la versión instalada.
- Tu nginx y su versión: probé nginx 1.28 en contenedor, sobre la red del equipo,
  y sin IPv6.
- La construcción con `xlsx` 0.20.3 (ver arriba) y el consumo con muchos firmantes
  a la vez.
- Lectores de pantalla.
- Una persona con varios campos que ponga trazos distintos en cada uno: el servidor
  usa el primero en todos (ya era así).
- Los correos de documentos creados desde la pantalla de administración: siguen en
  inglés. Los documentos creados por la API de servicio no los usan.

## Capturas

Chromium. Cada paso está en los tres anchos; en la carpeta
[`micrxn-sign/evidencia-es`](micrxn-sign/evidencia-es) están también las de texto
al 200 % (`-200`) y las de WebKit del recorrido principal a 390 px.

| Paso | 390 | 820 | 1440 |
|---|---|---|---|
| Abrir la liga | <img src="micrxn-sign/evidencia-es/390/01-abrir-liga.jpg" width="150" alt="Abrir la liga, 390 px"> | <img src="micrxn-sign/evidencia-es/820/01-abrir-liga.jpg" width="210" alt="Abrir la liga, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/01-abrir-liga.jpg" width="300" alt="Abrir la liga, 1440 px"> |
| Escribir el código | <img src="micrxn-sign/evidencia-es/390/02-escribir-codigo.jpg" width="150" alt="Escribir el código, 390 px"> | <img src="micrxn-sign/evidencia-es/820/02-escribir-codigo.jpg" width="210" alt="Escribir el código, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/02-escribir-codigo.jpg" width="300" alt="Escribir el código, 1440 px"> |
| Aceptar y leer | <img src="micrxn-sign/evidencia-es/390/03-aviso.jpg" width="150" alt="Aceptar y leer, 390 px"> | <img src="micrxn-sign/evidencia-es/820/03-aviso.jpg" width="210" alt="Aceptar y leer, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/03-aviso.jpg" width="300" alt="Aceptar y leer, 1440 px"> |
| Leer el PDF | <img src="micrxn-sign/evidencia-es/390/04-leer-documento.jpg" width="150" alt="Leer el PDF, 390 px"> | <img src="micrxn-sign/evidencia-es/820/04-leer-documento.jpg" width="210" alt="Leer el PDF, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/04-leer-documento.jpg" width="300" alt="Leer el PDF, 1440 px"> |
| Todavía no es tu turno | <img src="micrxn-sign/evidencia-es/390/05-no-es-tu-turno.jpg" width="150" alt="Todavía no es tu turno, 390 px"> | <img src="micrxn-sign/evidencia-es/820/05-no-es-tu-turno.jpg" width="210" alt="Todavía no es tu turno, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/05-no-es-tu-turno.jpg" width="300" alt="Todavía no es tu turno, 1440 px"> |
| Dibujar la firma | <img src="micrxn-sign/evidencia-es/390/07-firma-dibujada.jpg" width="150" alt="Dibujar la firma, 390 px"> | <img src="micrxn-sign/evidencia-es/820/07-firma-dibujada.jpg" width="210" alt="Dibujar la firma, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/07-firma-dibujada.jpg" width="300" alt="Dibujar la firma, 1440 px"> |
| Confirmar | <img src="micrxn-sign/evidencia-es/390/08-confirmar.jpg" width="150" alt="Confirmar, 390 px"> | <img src="micrxn-sign/evidencia-es/820/08-confirmar.jpg" width="210" alt="Confirmar, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/08-confirmar.jpg" width="300" alt="Confirmar, 1440 px"> |
| Firma en el documento | <img src="micrxn-sign/evidencia-es/390/09-firma-en-documento.jpg" width="150" alt="Firma en el documento, 390 px"> | <img src="micrxn-sign/evidencia-es/820/09-firma-en-documento.jpg" width="210" alt="Firma en el documento, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/09-firma-en-documento.jpg" width="300" alt="Firma en el documento, 1440 px"> |
| Ya firmaste | <img src="micrxn-sign/evidencia-es/390/10-ya-firmaste.jpg" width="150" alt="Ya firmaste, 390 px"> | <img src="micrxn-sign/evidencia-es/820/10-ya-firmaste.jpg" width="210" alt="Ya firmaste, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/10-ya-firmaste.jpg" width="300" alt="Ya firmaste, 1440 px"> |
| Volver después de firmar | <img src="micrxn-sign/evidencia-es/390/11-ya-habias-firmado.jpg" width="150" alt="Volver después de firmar, 390 px"> | <img src="micrxn-sign/evidencia-es/820/11-ya-habias-firmado.jpg" width="210" alt="Volver después de firmar, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/11-ya-habias-firmado.jpg" width="300" alt="Volver después de firmar, 1440 px"> |
| Escribir la firma | <img src="micrxn-sign/evidencia-es/390/12-firma-escrita.jpg" width="150" alt="Escribir la firma, 390 px"> | <img src="micrxn-sign/evidencia-es/820/12-firma-escrita.jpg" width="210" alt="Escribir la firma, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/12-firma-escrita.jpg" width="300" alt="Escribir la firma, 1440 px"> |
| Ya firmaron todos | <img src="micrxn-sign/evidencia-es/390/13-firmaron-todos.jpg" width="150" alt="Ya firmaron todos, 390 px"> | <img src="micrxn-sign/evidencia-es/820/13-firmaron-todos.jpg" width="210" alt="Ya firmaron todos, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/13-firmaron-todos.jpg" width="300" alt="Ya firmaron todos, 1440 px"> |
| Documento terminado | <img src="micrxn-sign/evidencia-es/390/14-documento-terminado.jpg" width="150" alt="Documento terminado, 390 px"> | <img src="micrxn-sign/evidencia-es/820/14-documento-terminado.jpg" width="210" alt="Documento terminado, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/14-documento-terminado.jpg" width="300" alt="Documento terminado, 1440 px"> |
| Rechazar | <img src="micrxn-sign/evidencia-es/390/20-rechazar.jpg" width="150" alt="Rechazar, 390 px"> | <img src="micrxn-sign/evidencia-es/820/20-rechazar.jpg" width="210" alt="Rechazar, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/20-rechazar.jpg" width="300" alt="Rechazar, 1440 px"> |
| Rechazaste | <img src="micrxn-sign/evidencia-es/390/21-rechazaste.jpg" width="150" alt="Rechazaste, 390 px"> | <img src="micrxn-sign/evidencia-es/820/21-rechazaste.jpg" width="210" alt="Rechazaste, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/21-rechazaste.jpg" width="300" alt="Rechazaste, 1440 px"> |
| Lo rechazó otra persona | <img src="micrxn-sign/evidencia-es/390/22-documento-rechazado.jpg" width="150" alt="Lo rechazó otra persona, 390 px"> | <img src="micrxn-sign/evidencia-es/820/22-documento-rechazado.jpg" width="210" alt="Lo rechazó otra persona, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/22-documento-rechazado.jpg" width="300" alt="Lo rechazó otra persona, 1440 px"> |
| Acceso terminado | <img src="micrxn-sign/evidencia-es/390/23-acceso-terminado.jpg" width="150" alt="Acceso terminado, 390 px"> | <img src="micrxn-sign/evidencia-es/820/23-acceso-terminado.jpg" width="210" alt="Acceso terminado, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/23-acceso-terminado.jpg" width="300" alt="Acceso terminado, 1440 px"> |
| Documento cancelado | <img src="micrxn-sign/evidencia-es/390/24-documento-cancelado.jpg" width="150" alt="Documento cancelado, 390 px"> | <img src="micrxn-sign/evidencia-es/820/24-documento-cancelado.jpg" width="210" alt="Documento cancelado, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/24-documento-cancelado.jpg" width="300" alt="Documento cancelado, 1440 px"> |
| Plazo vencido | <img src="micrxn-sign/evidencia-es/390/25-plazo-vencido.jpg" width="150" alt="Plazo vencido, 390 px"> | <img src="micrxn-sign/evidencia-es/820/25-plazo-vencido.jpg" width="210" alt="Plazo vencido, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/25-plazo-vencido.jpg" width="300" alt="Plazo vencido, 1440 px"> |
| Liga que no funciona | <img src="micrxn-sign/evidencia-es/390/26-liga-no-funciona.jpg" width="150" alt="Liga que no funciona, 390 px"> | <img src="micrxn-sign/evidencia-es/820/26-liga-no-funciona.jpg" width="210" alt="Liga que no funciona, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/26-liga-no-funciona.jpg" width="300" alt="Liga que no funciona, 1440 px"> |
| Código incorrecto o vencido | <img src="micrxn-sign/evidencia-es/390/30-codigo-incorrecto.jpg" width="150" alt="Código incorrecto o vencido, 390 px"> | <img src="micrxn-sign/evidencia-es/820/30-codigo-incorrecto.jpg" width="210" alt="Código incorrecto o vencido, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/30-codigo-incorrecto.jpg" width="300" alt="Código incorrecto o vencido, 1440 px"> |
| Bloqueo por intentos | <img src="micrxn-sign/evidencia-es/390/31-bloqueo.jpg" width="150" alt="Bloqueo por intentos, 390 px"> | <img src="micrxn-sign/evidencia-es/820/31-bloqueo.jpg" width="210" alt="Bloqueo por intentos, 820 px"> | <img src="micrxn-sign/evidencia-es/1440/31-bloqueo.jpg" width="300" alt="Bloqueo por intentos, 1440 px"> |

### Correos, constancia y documento firmado

| Invitación | Código | Terminado |
|---|---|---|
| <img src="micrxn-sign/evidencia-es/390/correo-invitacion.jpg" width="220" alt="correo: invitacion"> | <img src="micrxn-sign/evidencia-es/390/correo-codigo.jpg" width="220" alt="correo: codigo"> | <img src="micrxn-sign/evidencia-es/390/correo-terminado.jpg" width="220" alt="correo: terminado"> |

<img src="micrxn-sign/evidencia-es/constancia-1.jpg" width="330" alt="constancia-1">
<img src="micrxn-sign/evidencia-es/constancia-2.jpg" width="330" alt="constancia-2">
<img src="micrxn-sign/evidencia-es/documento-firmado-4.jpg" width="330" alt="documento-firmado-4">
