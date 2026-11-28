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
