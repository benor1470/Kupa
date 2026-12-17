#!/bin/sh

set -eux

# Firestore needs no migrations: the database is ready as soon as it exists.
# The standalone build's own server entry point, in place of `next start`.
exec node server.js
