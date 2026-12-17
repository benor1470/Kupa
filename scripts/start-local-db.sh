#!/bin/bash

# Starts the Firestore emulator on localhost:8080. Its data is kept in memory
# only, and lost when it stops.
result=$(docker ps | grep spliit-firestore)
if [ $? -eq 0 ];
then
    echo "Firestore emulator already running."
else
    docker run --name spliit-firestore -d --rm -p 8080:8080 \
        gcr.io/google.com/cloudsdktool/google-cloud-cli:emulators \
        gcloud emulators firestore start --host-port=0.0.0.0:8080
fi
