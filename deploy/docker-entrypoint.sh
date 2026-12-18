#!/bin/sh
set -e

if [ -d /app/templates-default ]; then
  mkdir -p /app/templates
  if [ -w /app/templates ]; then
    cp -rn /app/templates-default/. /app/templates/
  fi
fi

exec "$@"
