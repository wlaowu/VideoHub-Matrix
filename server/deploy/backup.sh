#!/bin/sh
# Run with the migration role. No passwords in arguments or success markers.
set -eu
umask 077
: "${DATABASE_URL:?owner database URL required}"
: "${YOUTUBE_BACKUP_DIR:?private backup directory required}"
: "${YOUTUBE_BACKUP_STATUS_FILE:?separate status path required}"
case "$YOUTUBE_BACKUP_DIR" in /*) ;; *) exit 2 ;; esac
status=$YOUTUBE_BACKUP_STATUS_FILE
case "$status" in */|*.dump) exit 2 ;; /*) ;; *) exit 2 ;; esac
[ -d "$YOUTUBE_BACKUP_DIR" ] && [ -w "$YOUTUBE_BACKUP_DIR" ] || exit 2
[ ! -L "$status" ] && { [ ! -e "$status" ] || [ -f "$status" ]; } || exit 2
days=${YOUTUBE_BACKUP_KEEP_DAYS:-}
if [ -n "$days" ]; then
  case "$days" in *[!0-9]*|0*) exit 2 ;; esac
  # Keep the age in seconds representable as a signed 64-bit time.
  [ "$days" -lt "$((9223372036854775807 / 86400))" ] 2>/dev/null || exit 2
fi

stamp=$(date -u +%Y%m%dT%H%M%SZ)
archive="$YOUTUBE_BACKUP_DIR/videohub-$stamp.dump"
marker=$(mktemp "$status.XXXXXX")
stage=
cleanup() {
  rm -f "$marker"
  if [ -n "$stage" ]; then
    rm -f "$stage/archive"
    rmdir "$stage"
  fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
stage=$(mktemp -d "$YOUTUBE_BACKUP_DIR/.backup.XXXXXX")
node dist/cli.mjs backup "$stage/archive"
pg_restore --list "$stage/archive" >/dev/null
# Read all compressed entries before publishing. Never replace a same-second archive.
pg_restore --file=/dev/null "$stage/archive"
ln -T "$stage/archive" "$archive"
rm "$stage/archive"
rmdir "$stage"
stage=

# Retention is opt-in and applies only to scheduled archives in this directory.
if [ -n "$days" ]; then
  find "$YOUTUBE_BACKUP_DIR" -maxdepth 1 -regextype posix-extended -type f \
    -regex '.*/videohub-[0-9]{8}T[0-9]{6}Z\.dump' -mtime "+$days" -delete
fi
date -u +%Y-%m-%dT%H:%M:%S.000Z > "$marker"
chmod 644 "$marker"
mv -fT "$marker" "$status"
trap - EXIT
