# Releasing to npm and GitHub

Pushing a new stable version tag on the current tip of `main` starts
[Publish to npm and GitHub Releases](.github/workflows/publish.yml). It calls the same
[Windows build](.github/workflows/ci.yml) used by pull requests. The Windows
job runs the controller and bitmap tests, builds the JS and x64 addon, checks
the tarball contents and tests the installed package in two Electron versions.
For a tag, it also builds the portable demo from that tarball and renders the
release notes from the reviewed changelog.

Only the Ubuntu job in `production` has OIDC permission. It verifies the
SHA-512 digest and publishes that exact archive without running package scripts.
A fresh runner downloads the public package and checks its SHA-512 digest against
the Windows build. The download can become available after the metadata.
After verification, a separate job checks the tag and publishes the GitHub Release.
Branch pushes, pull requests and manual Windows builds cannot publish.

## Review the source

Use Windows x64, Node 24, Corepack, rustup, MSVC and the Windows SDK.
Run the PowerShell commands below from the repository root.

- Choose an unused stable version and update `package.json`, `native/Cargo.toml`
  and the `taskbar_thumbnail` entry in `native/Cargo.lock`.
- Keep `repository.url` in sync with the public GitHub repository for provenance.
- Review `THIRD_PARTY_NOTICES.txt` after a Rust dependency change. From
  `native/`, list runtime crates with
  `cargo tree --locked --target x86_64-pc-windows-msvc -e normal,no-proc-macro --prefix none | Sort-Object -Unique`.
  The napi-rs crates share the upstream license for
  [napi](https://github.com/napi-rs/napi-rs/blob/8bab46ee5dfd48a7b51e8bad3d09aed315ada4df/LICENSE)
  and [napi-sys](https://github.com/napi-rs/napi-rs/blob/37109f133043aff379a38edfb8b1548e7e9309e5/LICENSE).

## Prepare the changelog and release notes

Use a checkout with the full Git history and stable tags. Preview the generated
[CHANGELOG.md](CHANGELOG.md) on stdout, then update it when ready.

```powershell
node scripts/release.mjs
node scripts/release.mjs --write
git diff -- CHANGELOG.md
```

The script lists non-merge commits since the highest stable `vX.Y.Z` tag reachable
from HEAD. Without a stable tag it uses the full history. Running it again replaces
only the draft between the `git history` comments in **Unreleased**. Keep the
reviewed entries, fold in any missing changes and remove the draft block.

Move the reviewed entries under a heading following the existing format.
Include the npm version link, the release date and any migration steps.
Preview the notes for the version in `package.json` or select a specific
version from the changelog. Both commands print to stdout.

```powershell
node scripts/release.mjs --notes
node scripts/release.mjs --notes --version=0.1.1
```

The Windows job requires a single nonempty section for the tagged version.
It rejects a section that still contains the draft markers. The notes include
the reviewed text, exact npm install command, tested Electron versions,
verification instructions, source tag and a link to the release workflow run.

## Build a candidate without signing in

```powershell
corepack enable
yarn install --immutable
yarn check
yarn test
yarn test:native
yarn build
npm pack --dry-run --foreground-scripts
```

Stop if any step fails. Use a fresh directory for each candidate so a later
build cannot replace an archive that someone has already reviewed.

```powershell
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$out = New-Item -ItemType Directory -Path "artifacts/release/$version-$(Get-Date -Format yyyyMMdd-HHmmss)" -ErrorAction Stop
$json = npm pack --json --pack-destination $out.FullName
if ($LASTEXITCODE) { throw 'npm pack failed' }
$json | Set-Content -Encoding utf8 "$out/pack.json"
$pack = ($json -join "`n") | ConvertFrom-Json
$archive = Join-Path $out $pack.filename
tar -tf $archive
Get-FileHash $archive -Algorithm SHA256
$pack.integrity
```

The `prepack` hook rebuilds the JavaScript, declarations and Windows x64
addon. Check the 14 entries against the manifest. Expect the package manifest,
README, LICENSE, NOTICE, third-party notices, four JS files, their declarations
and `prebuilds/win32-x64/taskbar_thumbnail.node`. Keep local paths, profiles,
credentials and developer files out of the archive.

## Verify the exact archive

The Windows job uses the minimum Electron version from the peer range and the
development version from the lockfile. Both runs install the same archive with
scripts disabled, compare npm integrity, check CJS and ESM imports, create an
ASAR and load the native addon from the unpacked directory. The Electron checks
use real image decoding, hidden windows and message hooks.

On a Windows desktop, also run the DWM checks for both versions. Supply the
path to the minimum version's executable in `$minimumElectron`.

```powershell
yarn test:electron "--archive=$archive" --desktop
yarn test:electron "--archive=$archive" "--electron=$minimumElectron" --desktop
```

Build the portable demo from the same candidate and launch it on the desktop.

```powershell
yarn demo:portable "--archive=$archive"
if ($LASTEXITCODE) { throw 'Portable demo build failed' }
$demo = "artifacts/portable/PulseSync-Taskbar-Thumbnail-$version-x64.exe"
Get-FileHash $demo -Algorithm SHA256
```

Before tagging, use `yarn example` to check a real taskbar hover, Alt+Tab and
Peek in both modes. Check hide/show, returning to the system preview and
moving the window between monitors with different DPI settings. These visual
checks need an interactive shell. The synthetic window messages do not prove
what Explorer displayed.

For performance measurements, use the same archive.

```powershell
$consumer = New-Item -ItemType Directory -Path "$out/consumer" -ErrorAction Stop
'{"name":"thumbnail-consumer","version":"0.0.0","private":true}' | Set-Content "$consumer/package.json"
npm install --prefix $consumer.FullName --offline --ignore-scripts --no-audit --no-fund $archive
$module = Join-Path $consumer "node_modules/$($pack.name)"
Get-FileHash "$module/prebuilds/win32-x64/taskbar_thumbnail.node" -Algorithm SHA256
yarn benchmark:pack $module
yarn benchmark --app=artifacts/benchmark/app.asar --output=release-current.json
```

Repeat the benchmark with `--electron=path/to/electron.exe` for the minimum supported
Electron and a distinct output file. Exercise image updates, RGBA, BGRA,
resize, clear and independent windows. See `docs/benchmark.md` for details.
Use `yarn example` for an interactive check of the source build.

## Publish an approved version

Wait for the Windows workflow to pass on `main`. Check that the release
version is new and that the checkout is clean. From the repository root,
run the following commands in PowerShell.

```powershell
git fetch origin main
if ($LASTEXITCODE -or (git status --porcelain) -or (git rev-parse HEAD) -ne (git rev-parse origin/main)) {
    throw 'Check out a clean copy of the current main commit'
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
git tag -s "v$version" -m "Release $version"
if ($LASTEXITCODE) { throw 'Tag creation failed' }
git push origin "refs/tags/v$version"
```

Follow the [release run](https://github.com/PulseSync-LLC/PulseSync-Electron-Taskbar-Thumbnail/actions/workflows/publish.yml).
Check the registry record with
`npm view "@pulsesync/electron-taskbar-thumbnail@$version" dist.integrity dist.attestations`.
Compare the digest to the **Windows job in this run**. Native binaries built
on another machine can differ. The `windows-package` and `github-release`
artifacts are retained for seven days. If `verify` times out, check npm and
rerun the failed jobs. Published versions are immutable.

## Verify the GitHub Release

The `release` job runs only after `verify` succeeds. It checks the archive
again, confirms that the remote tag resolves to the workflow commit and uses
GitHub CLI to create the release. Only this job has `contents: write`.
It attaches the portable EXE and `SHA256SUMS`, which lists the SHA-256 digests
of the EXE and the verified npm archive. Fetch the archive from npm using
the command in the release notes.

If GitHub publication fails after npm succeeds, inspect the release and its
assets before retrying only the failed job. Check for an existing draft if
an upload was interrupted. The release command requires an existing tag.

## Trusted publisher configuration

Keep the GitHub `production` environment limited to tags matching `v*`.
The npm package trusts `PulseSync-LLC/PulseSync-Electron-Taskbar-Thumbnail`,
workflow `publish.yml`, environment `production`, for direct publishing.
No npm secret is required. If the binding needs to be recreated, use
[npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/) and
complete the first release within two days.
