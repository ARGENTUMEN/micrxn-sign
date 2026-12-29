# Publicar MICRXN Sign detrás de un nginx que ya existe

Sustituye al Caddy incluido. Los dos archivos que se usan:

- `sign.example.org.conf`: la configuración de nginx. Mismas rutas que
  `apps/OpenSignServer/micrxn/publicRoutes.json`, mismos topes (16 KB; 1 MB
  para `signPdf`), rechazo de la cabecera `Authorization`, mismas cabeceras de
  seguridad y un registro de accesos que no guarda ligas, claves ni
  identificadores.
- `../../docker-compose.nginx.yml`: no arranca Caddy y publica **solo en
  127.0.0.1** el puerto PÚBLICO del servidor (18081 → 8081) y el cliente
  (13000 → 3000). El puerto INTERNO (8080) y la base siguen sin publicarse.

## Pasos

1. Copia `sign.example.org.conf` a `/etc/nginx/conf.d/`. Cambia
   `sign.example.org` por tu dominio y las dos rutas del certificado. Si tu
   equipo no tiene IPv6, borra las dos líneas `listen [::]:…`.
2. Pon en `server.env`:

   ```
   MICRXN_TRUSTED_PROXIES=10.213.78.1
   ```

3. Arranca:
   `docker compose -f docker-compose.yml -f docker-compose.nginx.yml up -d`
4. `nginx -t` y recarga nginx.

## Qué poner en MICRXN_TRUSTED_PROXIES

La dirección con la que **el contenedor del servidor** ve llegar a nginx, y
ninguna otra:

| Dónde corre nginx | Valor |
|---|---|
| En el equipo (caso normal) | la puerta de enlace de la red de Docker. `docker-compose.nginx.yml` la fija en `10.213.78.1` (se cambia con `MICRXN_SUBNET` y `MICRXN_GATEWAY`) |
| En otro contenedor de la misma red | la dirección fija de ese contenedor |
| En otro equipo | la dirección privada de ese equipo |

Para comprobarla: `docker network inspect <proyecto>_app-network` y busca
`Gateway`. No pongas un rango entero ni `0.0.0.0/0`: quien esté en esa lista
puede decir que es cualquier dirección. Si se deja vacía, todos los firmantes
comparten un solo tope de solicitudes y la constancia muestra la dirección de
la red interna en vez de la del firmante.

Si delante de nginx hay otro intermediario (un CDN), configura primero
`set_real_ip_from` y `real_ip_header` en nginx, para que `$remote_addr` sea el
visitante. nginx **reemplaza** `X-Forwarded-For`; no agrega.

Cambiar la subred de una instalación que ya corre obliga a recrear la red:
`docker compose … down` (sin `-v`: los volúmenes se conservan) y `up -d`.

## Diferencias con el Caddy incluido

- nginx no saca certificados por su cuenta: usa los tuyos.
- El registro de errores de este sitio se descarta (`/dev/null`): nginx escribe
  ahí la petición completa, con la liga, y ese formato no se puede cambiar. Un
  servicio caído se ve como 502 o 504 en el registro de accesos.
- La cabecera `Server` dice `nginx`, sin versión; Caddy la quita.
- Si tu nginx tiene otro registro global (por ejemplo, en el bloque `http` o un
  balanceador delante), revisa que tampoco guarde `$request` de este dominio.
