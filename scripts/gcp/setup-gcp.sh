#!/bin/bash
# Spliit on Cloud Run + Firestore: one-time Google Cloud setup.
# Run in Google Cloud Shell (console.cloud.google.com, the >_ icon), signed in as you.
#
#   BILLING_ACCOUNT=XXXXXX-XXXXXX-XXXXXX bash setup-gcp.sh
#
# Optional: PROJECT_ID=my-id (must be unique across Google Cloud), REGION=europe-west1
# Everything here stays inside the free tier; a 1-unit budget alert emails you if anything starts to cost.
set -euo pipefail

: "${BILLING_ACCOUNT:?Set BILLING_ACCOUNT to a billing account in good standing (gcloud billing accounts list)}"
PROJECT_ID="${PROJECT_ID:-split-helm2yaml}"
REGION="${REGION:-europe-west1}"   # Cloud Run domain mapping + Firestore both available here

echo "== Project $PROJECT_ID"
if ! gcloud projects describe "$PROJECT_ID" >/dev/null 2>&1; then
  gcloud projects create "$PROJECT_ID" --name="Spliit"
fi
gcloud billing projects link "$PROJECT_ID" --billing-account="$BILLING_ACCOUNT"
gcloud config set project "$PROJECT_ID"

echo "== APIs"
gcloud services enable run.googleapis.com firestore.googleapis.com \
  artifactregistry.googleapis.com cloudbuild.googleapis.com billingbudgets.googleapis.com \
  firebaserules.googleapis.com

echo "== Firestore (default) database, native mode (the free quota applies to it)"
if ! gcloud firestore databases describe --database='(default)' >/dev/null 2>&1; then
  gcloud firestore databases create --location="$REGION" --type=firestore-native \
    --delete-protection
fi
# Point-in-time recovery (7 days of history) has no free tier, so it is opt-in:
# run with ENABLE_PITR=1 to turn it on (a few cents a month for a small database).
if [ "${ENABLE_PITR:-0}" = "1" ]; then
  gcloud firestore databases update --database='(default)' --enable-pitr
fi

echo "== Docker image repository, keeps only the 3 newest images (free storage is 0.5 GB)"
if ! gcloud artifacts repositories describe spliit --location="$REGION" >/dev/null 2>&1; then
  gcloud artifacts repositories create spliit --repository-format=docker --location="$REGION"
fi
cat > /tmp/spliit-cleanup.json <<'JSON'
[
  {"name": "keep-newest", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": 3}},
  {"name": "delete-rest", "action": {"type": "Delete"}, "condition": {"tagState": "any"}}
]
JSON
gcloud artifacts repositories set-cleanup-policies spliit --location="$REGION" \
  --policy=/tmp/spliit-cleanup.json --no-dry-run

echo "== Role that can read, create and update documents but never delete them"
if ! gcloud iam roles describe spliitAppendOnly --project="$PROJECT_ID" >/dev/null 2>&1; then
  gcloud iam roles copy --source=roles/datastore.user \
    --destination=spliitAppendOnly --dest-project="$PROJECT_ID" --quiet
fi
gcloud iam roles update spliitAppendOnly --project="$PROJECT_ID" \
  --title='Spliit append-only Firestore user' \
  --remove-permissions=datastore.entities.delete --quiet >/dev/null

echo "== Service account the app runs as, with only that role"
SA="spliit-run@$PROJECT_ID.iam.gserviceaccount.com"
gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 || \
  gcloud iam service-accounts create spliit-run --display-name="Spliit on Cloud Run"
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:$SA" --role="projects/$PROJECT_ID/roles/spliitAppendOnly" \
  --condition=None >/dev/null
# An earlier version of this script gave the full Datastore User role; take it back.
gcloud projects remove-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:$SA" --role=roles/datastore.user --condition=None \
  >/dev/null 2>&1 || true

echo "== Let Cloud Build build and store the app image"
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:$PROJECT_NUMBER-compute@developer.gserviceaccount.com" \
  --role=roles/cloudbuild.builds.builder --condition=None >/dev/null

echo "== Deploys from GitHub Actions (Workload Identity Federation, no keys)"
GH_REPO="${GH_REPO:-benor1470/spliit}"
DEPLOYER="spliit-deployer@$PROJECT_ID.iam.gserviceaccount.com"
gcloud iam service-accounts describe "$DEPLOYER" >/dev/null 2>&1 || \
  gcloud iam service-accounts create spliit-deployer --display-name="Spliit deploys from GitHub"
for role in roles/run.admin roles/artifactregistry.writer; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="serviceAccount:$DEPLOYER" --role="$role" --condition=None >/dev/null
done
# The deployer may start the service as spliit-run, and nothing more.
gcloud iam service-accounts add-iam-policy-binding "$SA" \
  --member="serviceAccount:$DEPLOYER" --role=roles/iam.serviceAccountUser >/dev/null
gcloud iam workload-identity-pools describe github --location=global >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools create github --location=global \
    --display-name="GitHub Actions"
gcloud iam workload-identity-pools providers describe github --location=global \
  --workload-identity-pool=github >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools providers create-oidc github --location=global \
    --workload-identity-pool=github --display-name="GitHub" \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition="assertion.repository=='$GH_REPO'"
# Only workflows in $GH_REPO can act as the deployer.
gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER" \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/$GH_REPO" \
  >/dev/null
WIF_PROVIDER="projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/github"

echo "== Budget alert at 1 (in your billing currency) for this project"
gcloud billing budgets create --billing-account="$BILLING_ACCOUNT" \
  --display-name="Spliit alert" --budget-amount=1 \
  --filter-projects="projects/$PROJECT_ID" \
  --threshold-rule=percent=0.5 --threshold-rule=percent=1.0 \
  || echo "(budget not created; you can add one in Billing > Budgets & alerts)"

echo
echo "Done. Project: $PROJECT_ID, region: $REGION"
echo
echo "For GitHub Actions (repo $GH_REPO > Settings > Secrets and variables > Actions > Variables):"
echo "  GCP_PROJECT_ID=$PROJECT_ID"
echo "  GCP_REGION=$REGION"
echo "  GCP_WIF_PROVIDER=$WIF_PROVIDER"
echo "  GCP_DEPLOYER_SA=$DEPLOYER"
echo "Next: verify helm2yaml.com with Google (needed for the custom domain):"
echo "  gcloud domains verify helm2yaml.com"
echo "It opens Search Console, which gives you a TXT record to add in Cloudflare DNS."
