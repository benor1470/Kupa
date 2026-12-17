#!/usr/bin/env bash
# Turns on "Sign in with Google" for Kupa. Run it in Cloud Shell, signed in
# as the project's owner:
#   PROJECT_ID=kupa-split bash scripts/gcp/setup-firebase-auth.sh
#
# It adds Firebase to the project, registers the web app, lets the deploy
# read the sign-in settings (read-only), and allows sign-in from the site's
# addresses. Google's own sign-in screen has to be switched on once in the
# Firebase console; the script says when. It is safe to run again, and it
# removes nothing: it only adds.
set -euo pipefail

PROJECT_ID="${PROJECT_ID:-kupa-split}"
REGION="${REGION:-europe-west1}"
SERVICE="${SERVICE:-spliit}"
DOMAIN="${DOMAIN:-split.helm2yaml.com}"
DEPLOYER="github-deployer@$PROJECT_ID.iam.gserviceaccount.com"
FIREBASE="https://firebase.googleapis.com/v1beta1/projects/$PROJECT_ID"
AUTH="https://identitytoolkit.googleapis.com/admin/v2/projects/$PROJECT_ID"
TOKEN="$(gcloud auth print-access-token)"

api() {
  local method=$1 url=$2
  shift 2
  curl -sS -X "$method" "$url" \
    -H "Authorization: Bearer $TOKEN" \
    -H "x-goog-user-project: $PROJECT_ID" \
    -H 'Content-Type: application/json' "$@"
}

wait_for() {
  local name=$1 result
  for _ in $(seq 1 40); do
    result="$(api GET "https://firebase.googleapis.com/v1beta1/$name")"
    if [ "$(jq -r '.done // false' <<<"$result")" = true ]; then
      if jq -e '.error' <<<"$result" >/dev/null; then
        echo "$result"
        return 1
      fi
      return 0
    fi
    sleep 3
  done
  echo "Timed out waiting for $name"
  return 1
}

echo "1/5 Turning on the Firebase and sign-in APIs"
gcloud services enable firebase.googleapis.com identitytoolkit.googleapis.com \
  apikeys.googleapis.com --project "$PROJECT_ID"

echo "2/5 Adding Firebase to $PROJECT_ID"
if [ "$(api GET "$FIREBASE" | jq -r '.projectId // empty')" != "$PROJECT_ID" ]; then
  op="$(api POST "$FIREBASE:addFirebase" -d '{}')"
  name="$(jq -r '.name // empty' <<<"$op")"
  if [ -z "$name" ]; then
    echo "$op"
    echo
    echo "Google would not add Firebase from here. Open"
    echo "  https://console.firebase.google.com/"
    echo "choose 'Add project', pick $PROJECT_ID from the list, then run this script again."
    exit 1
  fi
  wait_for "$name"
fi

echo "3/5 Registering the Kupa web app"
if [ "$(api GET "$FIREBASE/webApps" | jq '.apps // [] | length')" = 0 ]; then
  op="$(api POST "$FIREBASE/webApps" -d '{"displayName":"Kupa"}')"
  wait_for "$(jq -r .name <<<"$op")"
fi

echo "4/5 Letting the deploy read the sign-in settings (read-only)"
for role in roles/firebase.viewer roles/firebaseauth.viewer; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="serviceAccount:$DEPLOYER" --role="$role" --condition=None >/dev/null
done

echo "5/5 Allowing sign-in from the site's addresses"
google="$(api GET "$AUTH/defaultSupportedIdpConfigs/google.com" | jq -r '.enabled // false')"
if [ "$google" != true ]; then
  echo
  echo "One click left. Open:"
  echo "  https://console.firebase.google.com/project/$PROJECT_ID/authentication/providers"
  echo "Press 'Get started' if it shows, choose Google, switch it on, pick your"
  echo "email as the support email, and Save. Then run this script again."
  exit 0
fi

run_host="$(gcloud run services describe "$SERVICE" --project "$PROJECT_ID" \
  --region "$REGION" --format='value(status.url)' | sed 's|^https://||')"
current="$(api GET "$AUTH/config")"
body="$(jq --arg d "$DOMAIN" --arg r "$run_host" '{authorizedDomains:
  ((.authorizedDomains // []) + [$d, $r] | map(select(. != "")) | unique)}' <<<"$current")"
api PATCH "$AUTH/config?updateMask=authorizedDomains" -d "$body" |
  jq -e '.authorizedDomains' >/dev/null

echo
echo "Done. Sign-in with Google turns on with the next deploy."
