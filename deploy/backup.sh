#!/bin/sh
# Nightly backup on the server: the database and the uploaded files into backups/<date>/, keeping 14 days.
# Run from the project folder, e.g. from cron:   0 3 * * *  cd /opt/labnotebook && sh deploy/backup.sh
# Then copy backups/ off the server (rclone to cloud storage, or another machine): a backup on the same disk
# does not survive losing the server.
set -eu
day=$(date +%Y-%m-%d)
out="backups/$day"
mkdir -p "$out"
docker compose exec -T db pg_dump -U labnotebook -Fc labnotebook > "$out/labnotebook.dump"
# (as root: the backup folder belongs to root, the container's own user could not write there)
docker compose run --rm -T --no-deps --user root -v "$(pwd)/$out:/out" --entrypoint tar backend -czf /out/media.tar.gz -C /data media
find backups -mindepth 1 -maxdepth 1 -type d -mtime +14 -exec rm -rf {} +
echo "backup written to $out"
# Restore: docker compose exec -T db pg_restore -U labnotebook -d labnotebook --clean < backups/<day>/labnotebook.dump
#          and unpack media.tar.gz into the media volume.
