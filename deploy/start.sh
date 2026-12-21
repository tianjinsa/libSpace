#!/bin/sh
set -eu
umask 027
cd /opt/libspace/current
exec /usr/bin/node --env-file=/etc/libspace/libspace.env --max-old-space-size=144 apps/server/dist/index.js
