# Starkeep apps

This repository holds the Photos product, which runs on [Starkeep](https://github.com/starkeep-org/starkeep-core): Photos for the browser, Photos Mobile, and the two packages they share. The repository also holds [Todo](#todo). Photos installs through the same path as a third-party app, and gets the Starkeep platform from the published `@starkeep/*` packages.

The repository as a whole is the unit to copy. Photos' web and mobile apps depend on the shared packages through the workspace, so the `photos/` folder alone does not install. To start an app from Photos, copy the whole repository.

## What Photos does

Photos shows the photos and videos in your Starkeep storage as one library. Photos does not keep a separate copy of your media. Instead, the app uses Starkeep's common shared storage that Starkeep apps can see, if they have permission to access photos and videos.

- Open a photo to see it full size, play a video, or read the camera, date and location details.
- Write a caption on any photo. Captions sync to your other devices.

Photos makes smaller "stand-in" copies of each photo and video so that the library loads quickly. The originals stay unchanged.

## Photos on the web

You can run the Photos web app locally, or you can deploy to the cloud to access your photos remotely on the web.

To add photos, use a watched folder from the Admin app, or install the mobile app on your phone.

## What is here

| Folder                    | What it is                                                                                                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `photos/`                 | Photos for the browser. The app runs on your computer and, once installed in the cloud, from any browser. Built with Vite and Hono. See [`photos/README.md`](photos/README.md). |
| `photos-mobile/`          | Photos Mobile, the Android app. The app shows the phone's photos and videos and syncs them with your Starkeep cloud. Built with Expo and React Native.                          |
| `todo/`                   | Todo, tasks for teams. The app runs in your Starkeep cloud, in any browser. Built with Vite, React and Hono. See [Todo](#todo).                                                 |
| `packages/photos-info/`   | The rows of a photo's info panel and their formatting, shared by both Photos apps.                                                                                              |
| `packages/photos-ladder/` | The sizes of Photos' renditions and the rule for picking one, shared by both Photos apps.                                                                                       |

## Install Photos

Install Starkeep first, as described in [Get Started](https://github.com/starkeep-org/starkeep-core#get-started) in `starkeep-core`'s README.

### 1. Get the Photos code

Clone this repository, and add the repository to the folders that Starkeep scans for apps:

```sh
git clone https://github.com/starkeep-org/starkeep-apps.git ~/starkeep-apps
starkeep source add ~/starkeep-apps
```

`starkeep source add` lists the apps that the folder holds. Photos appears as `photos`.

### 2. Install Photos on your computer

```sh
starkeep install photos --local --start
```

The install shows the access that Photos asks for: permission to read and write photo and video files in your Starkeep storage. Approve the access to finish the install. Open Photos from its card in Starkeep Admin (`starkeep admin`).

Photos shows the images from your watched folders. To add photos from your phone, install the mobile app.

### 3. Install Photos in the cloud

Deploy your Starkeep cloud first, as described in [Deploy Starkeep to your AWS account](https://github.com/starkeep-org/starkeep-core#deploy-starkeep-to-your-aws-account).

```sh
starkeep install photos --cloud
```

The command builds Photos, uploads it and creates its cloud resources, which takes a few minutes. After a failure, run the same command again. `--cloud` installs both the web app and the mobile app's registration. Use `--web` or `--mobile` to install only one of them.

To open Photos on the web, click **Open Photos ↗** on the Photos card in the **Cloud** section of Starkeep Admin. Sign in with your Starkeep account. Photos shows the photos that synced from your computer.

### 4. Install the Photos mobile app

The cloud accepts the mobile app only after you register Photos there. [Installing Photos in the cloud](#3-install-photos-in-the-cloud) with `--cloud` registers the app. For the mobile app without the web app, run `starkeep install photos --mobile`.

Photos Mobile is an Android app and needs Android 12 or later. An iOS version is in progress. Until the app is in the Play Store, the [Starkeep Discord](https://discord.gg/7fKjYaCxVy) has an APK download link. You can also [build the APK from source](#optional-build-the-apk-from-source).

1. Download the APK to your phone and install it. You may need to turn on the phone's "Install unknown apps" setting.
2. On your computer, run `starkeep status` and copy the address on the `CLOUD` line.
3. Open **Starkeep Photos** on the phone and tap **Sign in to Starkeep Cloud**.
4. Enter the cloud address and tap **Sign in**. The phone's browser opens your cloud's sign-in page.
5. Sign in with your Starkeep account. The browser returns you to the app.

The phone now syncs with your cloud. The app imports the most recent 14 days of photos and videos from your camera roll, and every new photo and video you take.

### (Optional) Build the APK from source

#### 1. Prerequisites

You need the following:

- This repository's dependencies. Run `pnpm install` at the root of this repository.
- JDK 17. Run `java -version` to check.
- The Android SDK, with platform tools. Android Studio installs both. Set `ANDROID_HOME` to the SDK folder, such as `~/Library/Android/sdk` on macOS.
- An Android phone with USB debugging turned on, connected over USB.
- A Starkeep account with the **Data** role. The admin account you created during the cloud deploy has the role by default.

#### 2. Generate the Android project

Run the following command at the root of this repository:

```sh
pnpm --filter @starkeep/photos-mobile prebuild
```

Run the command again after any change to `app.json`, the app icons or the native dependencies. Add `--clean` to regenerate the project from scratch.

#### 3. Build the app

```sh
cd photos-mobile/android
./gradlew assembleRelease
```

The first build downloads Gradle and the Android dependencies. The build writes the app to `photos-mobile/android/app/build/outputs/apk/release/app-release.apk`.

#### 4. Install the app on the phone

1. Run `adb devices` and confirm that the phone appears as `device`. Accept the USB debugging prompt on the phone if one appears.
2. From `photos-mobile/android`, install the app:

   ```sh
   adb install -r app/build/outputs/apk/release/app-release.apk
   ```

The `-r` flag updates an installed copy and keeps the app's data.

#### About the signing key

The build uses Expo's public debug key, and the Photos manifest declares the key's certificate by default. Anyone can build an app that the cloud accepts as Photos, so treat this build as a development build.

### Update Photos

`starkeep update photos` pulls this repository and applies the new code, in the cloud first and then on your computer. `starkeep update --all` updates Starkeep and every app together. [The CLI README](https://github.com/starkeep-org/starkeep-core/blob/main/packages/cli/README.md#update) describes the other update options.

## Todo

Todo keeps the tasks of teams. The person who creates a team decides who else can read it and who can also write. A project collects tasks of one team.

- Give a task a status, an assignee, notes, comments, subtasks, related tasks, Markdown files and images.
- Work without a connection. The browser keeps the tasks and sends the changes later. Creating or sharing a team, files and signing out need a connection.

Todo runs in the cloud alone:

```sh
starkeep install todo --cloud
```

Each person needs an account with access to Todo and a name. An admin gives both in Starkeep Admin.

## Write your own app

An app is any folder that holds a `starkeep.manifest.json` and depends on the published `@starkeep/*` packages. [`authoring-an-app.md`](https://github.com/starkeep-org/starkeep-core/blob/main/docs/authoring-an-app.md) in `starkeep-core` walks through the parts of an app. To start one, copy [`example-app`](https://github.com/starkeep-org/starkeep-core/tree/main/example-app) from `starkeep-core`, a small app that performs every app-facing data operation.

To install your app, run `starkeep install <your app's folder> --local`. The command also adds the folder to app discovery, so later commands accept the app's id. To list a folder of apps without installing one, run `starkeep source add <folder>`. [Create your first Starkeep app](https://github.com/starkeep-org/starkeep-core#create-your-first-starkeep-app) in `starkeep-core`'s README has a prompt that asks an AI coding agent to write an app.

## Run the tests

Install the dependencies, then run the tests, from the root of this repository:

```bash
pnpm install
pnpm test
```

`pnpm test` first runs `pnpm check:links`, which fails on any committed `link:` or `file:` path into `starkeep-core`, and then runs each app's own tests. Run `pnpm typecheck` to check the types. `pnpm test:integration` runs the slower suites that start processes or open sockets.

Photos' end-to-end suites, `pnpm test:e2e` and `pnpm test:aws` in `photos/`, boot a platform from a `starkeep-core` checkout. `scripts/link-core-harness.mjs` finds the checkout before each run, in `STARKEEP_CORE_DIR` or as the `starkeep-core` beside this repository, and links core's test harness. See [`photos/e2e/README.md`](photos/e2e/README.md).

Todo's `pnpm check`, `pnpm walk` and `pnpm walk:typing`, in `todo/`, run the app with the cloud's own code from a built `starkeep-core` checkout. `pnpm walk firefox` and `pnpm walk webkit` use another browser. `STARKEEP_CORE_DIR` names the checkout.

## Develop against an unreleased core

The apps use `@starkeep/*` packages from npm. To try an unreleased change to `starkeep-core`, point the packages at a local core checkout in your working tree only, as `photos-mobile/metro.config.js` describes. Release core before you commit anything that depends on the change. CI fails on a committed path into `starkeep-core`.
