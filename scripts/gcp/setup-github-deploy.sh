#!/bin/bash
# Lets GitHub Actions deploy this fork to Cloud Run, with no key to keep or
# leak. Run once in Google Cloud Shell, signed in as you, after setup-gcp.sh:
#
#   bash setup-github-deploy.sh
#
# GitHub proves to Google which repository and branch a workflow runs from
# (Workload Identity Federation). Only the "deploy" branch of benor1470/spliit
# is let in, and only as a deployer account that can build and deploy the app.
# The deployer cannot read or change the data: the app's own account does that,
# and it cannot delete anything.
#
# Optional: PROJECT_ID (default split-helm2yaml), REPO (default benor1470/spliit),
#           BRANCH (default deploy)
set -euo pipefail

PROJECT_ID="${PROJECT_ID:-split-helm2yaml}"
REPO="${REPO:-benor1470/spliit}"
BRANCH="${BRANCH:-deploy}"
POOL=github
PROVIDER=spliit
DEPLOYER="github-deployer@$PROJECT_ID.iam.gserviceaccount.com"
RUNTIME_SA="spliit-run@$PROJECT_ID.iam.gserviceaccount.com"

gcloud config set project "$PROJECT_ID"
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"

echo "== APIs"
gcloud services enable iamcredentials.googleapis.com sts.googleapis.com \
  run.googleapis.com artifactregistry.googleapis.com firebaserules.googleapis.com

echo "== Deployer account"
gcloud iam service-accounts describe "$DEPLOYER" >/dev/null 2>&1 || \
  gcloud iam service-accounts create github-deployer \
    --display-name="Deploys Spliit from GitHub"
for role in roles/run.admin roles/artifactregistry.writer roles/firebaserules.admin \
            roles/serviceusage.serviceUsageConsumer; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="serviceAccount:$DEPLOYER" --role="$role" --condition=None >/dev/null
done
# Cloud Run runs the app as spliit-run, so the deployer has to be allowed to
# hand that account to the service. It gets nothing else of it.
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" \
  --member="serviceAccount:$DEPLOYER" --role=roles/iam.serviceAccountUser >/dev/null

echo "== Trust GitHub, for $REPO on $BRANCH only"
gcloud iam workload-identity-pools describe "$POOL" --location=global >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools create "$POOL" --location=global \
    --display-name="GitHub Actions"
CONDITION="assertion.repository == '$REPO' && assertion.ref == 'refs/heads/$BRANCH'"
if gcloud iam workload-identity-pools providers describe "$PROVIDER" \
    --location=global --workload-identity-pool="$POOL" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers update-oidc "$PROVIDER" \
    --location=global --workload-identity-pool="$POOL" \
    --attribute-condition="$CONDITION"
else
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" \
    --location=global --workload-identity-pool="$POOL" \
    --display-name="benor1470/spliit" \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition="$CONDITION"
fi
gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER" \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository/$REPO" \
  >/dev/null

echo
echo "Done. GitHub's deploy workflow needs one value, your project number:"
echo
echo "  $PROJECT_NUMBER"
echo
echo "Add it in GitHub: $REPO > Settings > Secrets and variables > Actions >"
echo "Variables > New repository variable, named GCP_PROJECT_NUMBER."
echo "(It is not a secret. You can also send it to Claude to add.)"
