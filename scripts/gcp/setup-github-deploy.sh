#!/bin/bash
# Lets GitHub Actions deploy this fork to Cloud Run, with no key to keep or
# leak. Run once in Google Cloud Shell, signed in as you, after setup-gcp.sh:
#
#   bash setup-github-deploy.sh
#
# GitHub proves to Google which repository and branch a workflow runs from
# (Workload Identity Federation). Only the "deploy" branch of benor1470/Kupa
# is let in, and only as a deployer account that can build and deploy the app.
# The deployer cannot read or change the data: the app's own account does that,
# and it cannot delete anything.
#
# Optional: PROJECT_ID (default kupa-split; use the one setup-gcp.sh made),
#           REPO (default benor1470/Kupa), REPO_ID (GitHub's number for it;
#           looked up from REPO if not given), BRANCH (default deploy)
#
# The trust is tied to the repository's number, not its name, so renaming the
# repository or changing the case of its name doesn't break deploys.
set -euo pipefail

PROJECT_ID="${PROJECT_ID:-kupa-split}"
REPO="${REPO:-benor1470/Kupa}"
REPO_ID="${REPO_ID:-$(curl -fsS "https://api.github.com/repos/$REPO" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')}"
: "${REPO_ID:?Could not find the repository number for $REPO}"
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
    --display-name="Deploys Kupa from GitHub"
for role in roles/run.admin roles/artifactregistry.writer roles/firebaserules.admin \
            roles/serviceusage.serviceUsageConsumer; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="serviceAccount:$DEPLOYER" --role="$role" --condition=None >/dev/null
done
# Cloud Run runs the app as spliit-run, so the deployer has to be allowed to
# hand that account to the service. It gets nothing else of it.
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" \
  --member="serviceAccount:$DEPLOYER" --role=roles/iam.serviceAccountUser >/dev/null

echo "== Trust GitHub, for $REPO (number $REPO_ID) on $BRANCH only"
gcloud iam workload-identity-pools describe "$POOL" --location=global >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools create "$POOL" --location=global \
    --display-name="GitHub Actions"
CONDITION="assertion.repository_id == '$REPO_ID' && assertion.ref == 'refs/heads/$BRANCH'"
MAPPING="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.repository=assertion.repository,attribute.ref=assertion.ref"
if gcloud iam workload-identity-pools providers describe "$PROVIDER" \
    --location=global --workload-identity-pool="$POOL" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers update-oidc "$PROVIDER" \
    --location=global --workload-identity-pool="$POOL" \
    --attribute-mapping="$MAPPING" \
    --attribute-condition="$CONDITION"
else
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" \
    --location=global --workload-identity-pool="$POOL" \
    --display-name="$REPO" \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="$MAPPING" \
    --attribute-condition="$CONDITION"
fi
gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER" \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository_id/$REPO_ID" \
  >/dev/null

echo
echo "Done. Add these two in GitHub: $REPO > Settings > Secrets and variables >"
echo "Actions > Variables > New repository variable. Neither is a secret."
echo
echo "  GCP_PROJECT_ID      $PROJECT_ID"
echo "  GCP_PROJECT_NUMBER  $PROJECT_NUMBER"
