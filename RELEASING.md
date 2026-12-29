# Releasing to npm

Pushing a new stable version tag on the current tip of `main` starts
[Publish to npm](.github/workflows/publish.yml). It calls the same
[Windows build](.github/workflows/ci.yml) used by pull requests. The Windows
job runs the checks, builds the JS and x64 addon, loads the addon in Node
and checks the tarball contents. Only the Ubuntu job in `production` has
OIDC permission. It verifies the SHA-512 digest and publishes that exact archive
without running package scripts. A fresh runner downloads the public package
and checks its SHA-512 digest against the Windows build. The download can
become available after the metadata.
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

## Build a candidate without signing in

```powershell
corepack enable
yarn install --immutable
yarn check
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

```powershell
$consumer = New-Item -ItemType Directory -Path "$out/consumer" -ErrorAction Stop
'{"name":"thumbnail-consumer","version":"0.0.0","private":true}' | Set-Content "$consumer/package.json"
npm install --prefix $consumer.FullName --offline --ignore-scripts --no-audit --no-fund $archive
$module = Join-Path $consumer "node_modules/$($pack.name)"
Get-FileHash "$module/prebuilds/win32-x64/taskbar_thumbnail.node" -Algorithm SHA256
yarn benchmark:pack $module
yarn benchmark --app=artifacts/benchmark/app.asar --output=release-current.json
```

Check that `require` and named ESM imports resolve from the consumer directory.
The installed lockfile integrity must equal `$pack.integrity`. Repeat the
benchmark with `--electron=path/to/electron.exe` for the minimum supported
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
on another machine can differ. The `windows-package` artifact is retained
for seven days. If only `verify` times out, check the package on npm and rerun
just that job. Published versions are immutable.

## Trusted publisher configuration

Keep the GitHub `production` environment limited to tags matching `v*`.
The npm package trusts `PulseSync-LLC/PulseSync-Electron-Taskbar-Thumbnail`,
workflow `publish.yml`, environment `production`, for direct publishing.
No npm secret is required. If the binding needs to be recreated, use
[npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/) and
complete the first release within two days.
