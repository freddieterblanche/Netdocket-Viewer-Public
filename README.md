# NetDockets Viewer (desktop app)

This wraps the NetDockets Viewer web app in a Windows desktop application
(Electron) that installs like normal software and updates itself from GitHub
Releases. The app itself is unchanged: it still renames documents in your
OneDrive matter folders, keeps a per-matter SQLite chronology, and exports the
chronology PDF, all on your machine.

Everything after the one-time setup is just: bump the version, push a tag,
publish the release. Installed copies update themselves and offer a restart.

---

## 0. One required edit

Open `package.json` and replace `YOUR_GITHUB_USERNAME` (under `build.publish.owner`)
with your GitHub username or organisation. This is the only value you must set.
The repo name stays `netdockets-viewer` unless you change it in both places.

---

## 1. One-time GitHub setup

1. Create a new, empty GitHub repository named **netdockets-viewer** (private is fine).
2. In this folder, run:

   ```
   git init
   git add .
   git commit -m "NetDockets Viewer desktop app"
   git branch -M main
   git remote add origin https://github.com/YOUR_GITHUB_USERNAME/netdockets-viewer.git
   git push -u origin main
   ```

That is all the server setup. GitHub Actions (the workflow in
`.github/workflows/release.yml`) does the building for you, so you never compile
anything on your own PC.

---

## 2. Cut the first release

1. Make sure `version` in `package.json` is `1.0.0`.
2. Tag it and push the tag:

   ```
   git tag v1.0.0
   git push origin v1.0.0
   ```

3. Go to the repo on GitHub, open the **Actions** tab, and watch the build run
   (a few minutes). When it finishes it creates a **draft Release** with the
   Windows installer attached.
4. Open the repo's **Releases**, open the draft, and click **Publish release**.

That publish step is the safety gate: nothing reaches installed copies until you
publish. (If you ever want it fully automatic, add `"releaseType": "release"` to
the `build.publish` block in `package.json`.)

---

## 3. Install it on your PC

1. On the published Release, download the installer, named like
   `NetDockets Viewer Setup 1.0.0.exe`.
2. Run it. Because the app is not code-signed yet, Windows SmartScreen will show
   a blue "Windows protected your PC" box. Click **More info**, then
   **Run anyway**. This is expected for an in-house tool and only appears on the
   installer, not on updates.
3. The app installs with a Start-menu and desktop shortcut and opens in its own
   window.

---

## 4. Ship an update (the whole point)

Whenever I give you a new build, or you change the app yourself:

1. Replace `renderer/index.html` with the new version of the app (that single
   file is the entire app).
2. Bump `version` in `package.json`, for example to `1.1.0`.
3. Commit, tag, push the tag:

   ```
   git add .
   git commit -m "v1.1.0: <what changed>"
   git tag v1.1.0
   git push origin main --tags
   ```

4. Let Actions build, then **Publish release** on the new draft.

Installed copies check GitHub on launch, download the update in the background,
and pop up "Update ready, Restart now". Your matter data is untouched: it lives
in each matter folder (the `netdockets.sqlite` and tags files), not inside the
app.

---

## Running or building locally (optional)

You do not need this for the GitHub flow, but if you want to test on your own
machine:

```
npm install        # one time, downloads Electron
npm start          # run the app without installing
npm run dist       # build an installer into ./release without publishing
```

(`npm run dist` needs nothing from GitHub and signs nothing; it just produces the
`.exe` locally.)

---

## About the SmartScreen warning

The "unknown publisher" warning is purely because the installer is not signed
with a code-signing certificate. It does not affect how the app works. If you
later want it gone (worth it if other people at the firm will install it), buy a
code-signing certificate and add the signing details to the `win` block;
electron-builder will sign during the Actions build and the warning disappears.
Auto-updates keep working either way.

---

## What is in here

```
main.js                      Electron window + auto-update wiring
preload.js                   tiny, safe bridge (no Node exposed to the page)
renderer/index.html          the NetDockets Viewer app (unchanged single file)
build/icon.ico               Windows app icon
package.json                 app metadata + electron-builder config
.github/workflows/release.yml  builds the installer and publishes on a tag
```
