#!/bin/sh
# Sets up the lab notebook on a fresh cloud server (Ubuntu 24.04 or Debian 12, 2 GB RAM or more). Run as root, from
# the folder holding the notebook's files (tools/deploy/send_to_server.ps1 copies them to /opt/labnotebook and runs it):
#     sh deploy/server-setup.sh [domain]
# Without a domain the address is https://<server IP>.sslip.io: a free name that points at the IP, so Caddy gets a
# real certificate (no browser warning) without buying a domain. With your own domain, point its DNS A record at the
# server first. Safe to run again (keeps .env and the data).
set -eu
cd "$(dirname "$0")/.."
given_domain=${1:-}

# 1. Docker (the official install script) and a firewall that lets in SSH and the web only
if ! command -v docker >/dev/null 2>&1; then
    echo '== installing Docker'
    curl -fsSL https://get.docker.com | sh
fi
if iptables -S INPUT 2>/dev/null | grep -q -- '-j REJECT'; then
    # Oracle Cloud's Ubuntu: its own iptables rules end in REJECT (and ufw must stay off there): open the web above it.
    # The ports must also be open in the cloud console (the subnet's security list): see the README.
    for rule in tcp:80 tcp:443 udp:443; do
        proto=${rule%%:*}; port=${rule#*:}
        iptables -C INPUT -p "$proto" --dport "$port" -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p "$proto" --dport "$port" -j ACCEPT
    done
    if command -v netfilter-persistent >/dev/null 2>&1; then netfilter-persistent save >/dev/null 2>&1 || true; fi
elif command -v ufw >/dev/null 2>&1; then
    ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw allow 443/udp >/dev/null
    ufw --force enable >/dev/null
fi

# 2. .env: the address and new random secrets (made here, never sent anywhere)
ip=$(curl -fsS -4 https://api.ipify.org || hostname -I | awk '{print $1}')
domain=${given_domain:-$ip.sslip.io}
secret() { tr -dc 'A-Za-z0-9' </dev/urandom | head -c 50; }
if [ ! -f .env ]; then
    echo "== writing .env for $domain"
    cat > .env <<EOF
DOMAIN=$domain
DJANGO_SECRET_KEY=$(secret)
POSTGRES_PASSWORD=$(secret)
DJANGO_TIME_ZONE=America/Sao_Paulo
MAX_UPLOAD_MB=500
S3_BUCKET=
EOF
    chmod 600 .env
else
    sed -i "s/^DOMAIN=.*/DOMAIN=$domain/" .env
fi
mkdir -p backups

# 3. the notebook
echo '== building and starting the notebook (a few minutes the first time)'
docker compose up -d --build
for i in $(seq 1 60); do
    docker compose exec -T backend python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/api/auth/me/')" >/dev/null 2>&1 && break
    sleep 2
done

# 4. data brought from another notebook (send_to_server.ps1 -WithData): database and uploaded files
if [ -f transfer/labnotebook.dump ]; then
    echo '== restoring the data brought from the other notebook'
    docker compose exec -T db pg_restore -U labnotebook -d labnotebook --clean --if-exists --no-owner < transfer/labnotebook.dump || true
    if [ -f transfer/media.tar.gz ]; then
        docker compose run --rm -T --no-deps --user root -v "$(pwd)/transfer:/in" --entrypoint sh backend -c 'tar -xzf /in/media.tar.gz -C /data && chown -R notebook /data/media'
    fi
    docker compose restart backend
    mv transfer "transfer.restored.$(date +%Y%m%d%H%M)"
fi

# 5. nightly backups at 03:00, 14 days kept (copy backups/ off the server too: see the README)
line="0 3 * * * cd $(pwd) && sh deploy/backup.sh >> backups/backup.log 2>&1"
( crontab -l 2>/dev/null | grep -v 'deploy/backup.sh' ; echo "$line" ) | crontab -

echo
echo "  The notebook is at:  https://$domain"
echo "  First time without brought data? Make the first account:"
echo "      cd $(pwd) && docker compose exec backend python manage.py createsuperuser"
