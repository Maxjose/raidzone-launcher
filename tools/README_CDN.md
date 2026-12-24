# Guía de CDN y Publicación — RaidZone Launcher

## 1. Dónde actualizar dominio CDN y Client ID de Microsoft

1. **`src-tauri/src/brand.rs`**:
   - `CDN_BASE_URL`, `CATALOG_URL`, `META_BASE_URL` → cambiar `https://cdn.raidzone.gg` por tu dominio final.
   - `MS_CLIENT_ID` → pegar el **Application (client) ID** de tu nueva App en Microsoft Entra ID.
2. **`src-tauri/tauri.conf.json`**:
   - `plugins.updater.endpoints` → actualizar `https://cdn.raidzone.gg/launcher/latest.json` con tu dominio final.

## 2. Configuración Nginx recomendada en el VPS (Multi-Modpack)

```nginx
server {
    listen 80;
    server_name _;
    root /usr/share/nginx/html;
    server_tokens off;
    autoindex off;
    etag on;
    sendfile on;
    tcp_nopush on;
    tcp_nodelay on;
    keepalive_timeout 65;
    keepalive_requests 1000;

    gzip on;
    gzip_min_length 1024;
    gzip_types application/json text/plain;

    location = /health {
        access_log off;
        add_header Content-Type text/plain;
        add_header Cache-Control "no-store";
        return 200 "ok\n";
    }

    location ~* ^/(catalog\.json|launcher/latest\.json|packs/[^/]+/manifest(-alpha)?\.json)$ {
        add_header Cache-Control "no-cache, must-revalidate" always;
        add_header Access-Control-Allow-Origin "*" always;
        add_header Access-Control-Allow-Methods "GET, HEAD, OPTIONS" always;
        try_files $uri =404;
    }

    location ~* ^/packs/[^/]+/files(-alpha)?/ {
        gzip off;
        add_header Cache-Control "public, max-age=31536000, immutable" always;
        try_files $uri =404;
    }

    location ~* ^/packs/[^/]+/assets/ {
        add_header Cache-Control "public, max-age=86400" always;
        try_files $uri =404;
    }

    location ^~ /meta/ {
        add_header Cache-Control "public, max-age=3600" always;
        try_files $uri =404;
    }

    location / { try_files $uri =404; }
}
```

## 3. Secretos de GitHub Actions (`Maxjose/raidzone-launcher`)

En **Settings → Secrets and variables → Actions**:
- `TAURI_SIGNING_PRIVATE_KEY`: contenido completo de `C:\Users\Jose Parra\.tauri\raidzone-updater.key`
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: dejar vacío (llave generada sin contraseña).
