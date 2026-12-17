# Firestore

Spliit keeps its data in [Cloud Firestore](https://cloud.google.com/firestore)
(Native mode), and reaches it only from its own server. Nothing is ever deleted:
records are marked as deleted, or a change is added, and every change is kept in
the group's activity log with the record before and after it.

## Configuration

| Variable                         | Needed                     | What it does                                                                                                    |
| -------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `FIRESTORE_PROJECT_ID`           | No                         | The Google Cloud project. Defaults to the project of the credentials (on Cloud Run, the service's own project). |
| `FIRESTORE_DATABASE_ID`          | No                         | The database. Defaults to `(default)`, the one Firestore's free tier applies to.                                |
| `FIRESTORE_EMULATOR_HOST`        | Development and tests only | Points the app at a local emulator, e.g. `localhost:8080`. Never set it in production.                          |
| `GOOGLE_APPLICATION_CREDENTIALS` | Outside Google Cloud only  | A service account key file. On Cloud Run, leave it unset: the service account attached to the service is used.  |

The database needs no migrations and no indexes beyond the ones Firestore
creates by itself.

## How nothing gets deleted

1. **The code.** The data layer (`src/lib/api.ts`) never deletes: expenses get a
   `deletedAt`, split rows and documents a `removedAt`, and participants are
   never removed. Activities are created once and never changed. A test
   (`src/lib/no-delete.test.ts`) fails if a delete appears in the code that
   talks to Firestore.
2. **The client.** `src/lib/firestore.ts` makes the Firestore client throw on
   every way it has to delete a document, a collection or a field, so a delete
   added by mistake fails instead of running.
3. **The database.** In production, the app's service account gets a custom
   role without the `datastore.entities.delete` permission (below), so
   Firestore itself refuses a delete from the app.
4. **No direct access.** `firestore.rules` refuses every browser and mobile
   client. The server's service account is not subject to these rules; they
   only close the door to anyone who would try to reach the database with the
   project's web API key.

People with owner access to the Google Cloud project can still delete data
from the console. To be able to recover from that, turn on point-in-time
recovery (7 days) and deletion protection on the database (below).

## Setting up Google Cloud

Replace the values in the first lines.

```sh
PROJECT=your-project-id
REGION=europe-west1
SA=spliit-run

gcloud config set project "$PROJECT"
gcloud services enable firestore.googleapis.com run.googleapis.com \
  cloudbuild.googleapis.com artifactregistry.googleapis.com

# The database: Native mode, the (default) one. Deletion protection stops the
# database itself from being deleted; point-in-time recovery keeps 7 days of
# history to recover from a mistake.
gcloud firestore databases create --location="$REGION" --type=firestore-native \
  --delete-protection
gcloud firestore databases update --database='(default)' \
  --enable-pitr

# A role that can read, create and update documents, but not delete them:
# Datastore User, minus the delete permission.
gcloud iam roles copy --source=roles/datastore.user \
  --destination=spliitAppendOnly --dest-project="$PROJECT"
gcloud iam roles update spliitAppendOnly --project="$PROJECT" \
  --title='Spliit append-only Firestore user' \
  --remove-permissions=datastore.entities.delete

# The service account the app runs as, with only that role.
gcloud iam service-accounts create "$SA" --display-name='Spliit (Cloud Run)'
gcloud projects add-iam-policy-binding "$PROJECT" \
  --member="serviceAccount:$SA@$PROJECT.iam.gserviceaccount.com" \
  --role="projects/$PROJECT/roles/spliitAppendOnly"

# The security rules, which refuse every client (needs the Firebase CLI).
npx firebase-tools deploy --only firestore:rules --project "$PROJECT"
```

Then deploy the app from this repository's `Dockerfile`:

```sh
gcloud run deploy spliit --source . --region="$REGION" \
  --service-account="$SA@$PROJECT.iam.gserviceaccount.com" \
  --allow-unauthenticated \
  --set-env-vars=BASE_URL=https://split.example.com
```

`/api/health/readiness` answers 200 once the app can reach Firestore.

## Data layout

Everything a group holds lives under its document:

| Path                                 | Holds                                                                  |
| ------------------------------------ | ---------------------------------------------------------------------- |
| `groups/{groupId}`                   | The group: name, information, currency, `deleteAt`.                    |
| `groups/{groupId}/participants/{id}` | A participant: name and `position` (their order in the group).         |
| `groups/{groupId}/expenses/{id}`     | An expense, with its split rows (`paidFor`) and `documents` embedded.  |
| `groups/{groupId}/activities/{id}`   | One entry of the audit log, with the full record `before` and `after`. |

Expense dates are stored as `YYYY-MM-DD` strings, amounts in minor units, and
the conversion rate as a decimal string. The expense categories are constants
in `src/lib/categories.ts`.

A group's expenses are read whole and sorted, searched and paged on the server,
which suits groups of the size Spliit is used for and needs no composite index.

## Deploying from GitHub

`.github/workflows/deploy.yml` builds the image and deploys it to Cloud Run
whenever the `deploy` branch is pushed. It signs in to Google Cloud without a
stored key: Google trusts GitHub's word on which repository and branch the run
comes from (Workload Identity Federation), and only this fork's `deploy`
branch is let in.

Once, in Cloud Shell, as the project owner:

1. `bash scripts/gcp/setup-gcp.sh` with `BILLING_ACCOUNT` set: the project,
   Firestore, the app's append-only account.
2. `bash scripts/gcp/setup-github-deploy.sh`: the deployer account and the
   trust in GitHub. It prints the project number.
3. In GitHub, add the repository variables `GCP_PROJECT_ID` and
   `GCP_PROJECT_NUMBER` it prints, and enable Actions on the fork if GitHub asks.
4. Map the domain, which needs your own Google account because only a verified
   owner of the domain can: `gcloud domains verify helm2yaml.com`, then
   `gcloud beta run domain-mappings create --service spliit --domain split.helm2yaml.com --region europe-west1`,
   and the DNS record it lists, in Cloudflare as DNS only.

The deployer account can build images, deploy the service and publish the
Firestore rules. It cannot read or change the data.
