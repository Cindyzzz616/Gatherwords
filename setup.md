Restart backend server:

```
cd /Users/cindyzhang/Gatherwords
.venv/bin/python -m uvicorn server:app --host 0.0.0.0 --port 8000 --env-file .env
```

Have linq forward webhooks to local backend:

```
linq webhooks listen --forward-to http://localhost:8000/linq/webhook --events message.received
```

Your project is already linked to an Expo project, and `app.json` has web output configured. To publish it at `https://gatherwords.expo.app`:

1. In Terminal, go to the project and check that you’re logged in:

    ```bash
    cd /Users/cindyzhang/Gatherwords
    npx eas-cli@latest whoami
    ```

    If needed, log in with `npx eas-cli@latest login`.

2. Export and deploy a preview:

    ```bash
    npx expo export --platform web
    npx eas-cli@latest deploy
    ```

    On the first deployment, choose `gatherwords` as the preview subdomain, if it’s available. Test the preview URL Expo gives you.

3. When you’re ready to publish to the production URL:
    ```bash
    npx expo export --platform web
    npx eas-cli@latest deploy --prod
    ```

The production URL will be `https://gatherwords.expo.app` if that subdomain is assigned to this project. Expo Hosting serves the web app, not the FastAPI backend, so make sure the app’s production API URLs point to a publicly reachable backend. `EXPO_PUBLIC_*` values are included in the exported web app.

See Expo’s guides for [getting started](https://docs.expo.dev/eas/hosting/get-started/) and [production aliases](https://docs.expo.dev/eas/hosting/deployments-and-aliases/).

## Web home-screen icon

The PWA manifest and iPhone touch icon use the files in `public/`. Replace
`apple-touch-icon.png`, `icon-192.png`, and `icon-512.png` to change the
home-screen icon. The browser-tab favicon is configured separately in `app.json`.

After changing the icons, export and deploy the web app again:

```bash
npx expo export --platform web
npx eas-cli@latest deploy --prod
```

Remove the old home-screen shortcut from the device and add it again to refresh
its cached icon.

## Deploy the backend to Cloud Run

The Expo-hosted web app cannot reach a backend running on `localhost` or a
private LAN address. The included `Dockerfile` builds the FastAPI service and
caches the Whisper model in the image. `.dockerignore` deliberately limits the
build context to backend files so local environment files and service-account
JSON files are not uploaded with the source.

Use the Google Cloud project connected to Firebase. Cloud Run needs a
billing-enabled project even if usage stays within its free tier. The free tier
is a monthly allowance, not a spending cap; usage beyond it and related
services can be billed. The service is configured to scale to zero and the
deploy command below caps it at one 2-GiB instance.

1. Install and authenticate the Google Cloud CLI, select the Firebase project,
   and enable the required APIs:

   ```bash
   gcloud auth login
   gcloud config set project YOUR_FIREBASE_PROJECT_ID
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
   ```

2. Create a runtime service account and grant it Firestore access:

   ```bash
   PROJECT_ID="$(gcloud config get-value project)"
   gcloud iam service-accounts create gatherwords-api
   gcloud projects add-iam-policy-binding "$PROJECT_ID" \
     --member="serviceAccount:gatherwords-api@$PROJECT_ID.iam.gserviceaccount.com" \
     --role="roles/datastore.user"
   ```

   Cloud Run uses this service identity through Application Default
   Credentials. Do not upload or configure a Firebase service-account JSON key.

3. In Google Cloud Secret Manager, create secrets named
   `LINQ_API_KEY`, `LINQ_PHONE_NUMBER`, and `LINQ_WEBHOOK_SECRET`, and add their
   values there. Grant the `gatherwords-api` service account
   `roles/secretmanager.secretAccessor` on each secret. If AI practice is
   enabled, also create `OPENAI_API_KEY` and grant access to it. Do not put
   secret values in source files or deployment commands.

4. From the project root, deploy the service:

   ```bash
   PROJECT_ID="$(gcloud config get-value project)"
   gcloud run deploy gatherwords-api \
     --source . \
     --region us-central1 \
     --allow-unauthenticated \
     --service-account "gatherwords-api@$PROJECT_ID.iam.gserviceaccount.com" \
     --memory 2Gi \
     --cpu 1 \
     --concurrency 1 \
     --max 1 \
     --timeout 300 \
     --set-secrets "LINQ_API_KEY=LINQ_API_KEY:latest,LINQ_PHONE_NUMBER=LINQ_PHONE_NUMBER:latest,LINQ_WEBHOOK_SECRET=LINQ_WEBHOOK_SECRET:latest"
   ```

   The HTTP service is public so the web app and Linq can reach it. Linq sends
   and transcription requests require a Firebase sign-in token; sends are also
   checked against the signed-in user's saved contact. The webhook verifies
   Linq's signature. If AI practice is enabled, create and grant access to the
   `OPENAI_API_KEY` secret, then attach it to the deployed service:

   ```bash
   gcloud run services update gatherwords-api \
     --region us-central1 \
     --update-secrets "OPENAI_API_KEY=OPENAI_API_KEY:latest"
   ```

5. Get the service URL and confirm it is healthy:

   ```bash
   gcloud run services describe gatherwords-api --region us-central1 --format='value(status.url)'
   curl "$(gcloud run services describe gatherwords-api --region us-central1 --format='value(status.url)')/health"
   ```

6. Set all three Expo API URLs to that HTTPS URL when exporting the production
   web app, then deploy it:

   ```bash
   EXPO_PUBLIC_LINQ_SERVER_URL=https://YOUR-CLOUD-RUN-URL \
   EXPO_PUBLIC_TRANSCRIPTION_URL=https://YOUR-CLOUD-RUN-URL \
   EXPO_PUBLIC_PRACTICE_SERVER_URL=https://YOUR-CLOUD-RUN-URL \
   npx expo export --platform web
   npx eas-cli@latest deploy --prod
   ```

7. In Linq's webhook settings, send `message.received` events to
   `https://YOUR-CLOUD-RUN-URL/linq/webhook`. Keep the signing secret in
   Secret Manager. The local `linq webhooks listen` command is only for
   development.

The Firebase ID-token checks require the production app's Firebase Auth
configuration to remain enabled. The backend's CORS policy permits the
production Expo domain and its deployment previews.
