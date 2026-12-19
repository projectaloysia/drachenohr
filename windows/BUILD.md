# Drachensinn Companion 0.6.2 for Windows x64

## Build and verify

Use a clean checkout, PowerShell 7, .NET Framework 4.8, Git, Node.js 22.14+ and npm. Run from the repository root.

```powershell
npm ci
npm run build
pwsh -NoProfile -File windows/Build.ps1
pwsh -NoProfile -File windows/Test.ps1
```

The unsigned installer is `.local/v062/release/drachensinn-companion-0.6.2-windows-x64.exe`. Build.ps1 prints its SHA-256. The compiler may produce different assembly metadata on different runs.

MakePayload.ps1 stages the tracked application sources, the demo, two fixture WAVs with their key, user documentation, both plugin descriptors (`plugin.json` and `.codex-plugin/plugin.json`) and three files under `skills/drachensinn/`. It checks the extension, including `frames.js`, against `dist/drachensinn/` and adds only the two generated files `extension/media.js` and `extension/MEDIABUNNY-LICENSE.txt`. Run the browser build again after changing any extension file. The staging directory never receives a recursive copy of the checkout, browser profiles or developer build output.

The script verifies both the Node ZIP and executable against [Node.js 24.24.0 checksums](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt) and checks the executable's OpenJS Foundation Authenticode signature. It can reuse the verified Node archive and npm download cache from `.local/v061/runtime-cache/`. Each build installs fresh production dependencies pinned by package-lock.json with npm lifecycle scripts disabled. The build rejects links, known private files, absolute build paths and private media or session URLs. The local synchronized player still requires external yt-dlp and FFmpeg on PATH. Neither is required for the packaged browser extension or bundled synthetic demo.

Test.ps1 uses reflection to unpack both modes twice under separate paths with spaces and Chinese characters. It never calls the installer entry point, creates shortcuts or accesses the Chrome host registry. It compares the browser files with the current browser build, checks the packaged player assets, invokes the bundled MCP server in an isolated profile and verifies both tools, including denial of audio access without sharing. It checks host migration, missing Codex and skip behavior. With `codex.exe` on PATH it also checks fresh registration, repeated registration, legacy upgrades, modified and disabled settings and preservation of comments using a temporary `CODEX_HOME`.

For the packaged extension tests, set `CHROMIUM` to Chrome for Testing and `TEST_EXTENSION` to the absolute path of the extracted `Browser/extension` under the test directory printed by Test.ps1. Run `npm run test:extension` followed by `npm run test:timeline`. Optionally set `TEST_EYE_ALL=1` with FFmpeg on PATH to decode both tracks in every synthetic clip. Run `npm test` for protocol, handoff and capture checks.

## Installation and migration

Browser is the default even when Codex is present. This mode only extracts the browser files and writes an installation marker outside the extension directory. Both modes require the user to load the unpacked extension in Chrome. Supported Bilibili pages automatically offer WebM clips with original audio and separate WAV clips. Neither output requires desktop capture.

Choosing Companion also installs the panel, local demo, Node runtime and MCP server. It registers the native messaging host for the current user and creates versioned shortcuts. Codex registration requires a separate opt-in. The plugin and skill files stay inside the application directory. The installer never installs them into a client profile. The unpublished 0.6.1 test build is excluded from host and Codex migrations.

The native host keeps its original name, extension ID and manifest. The installer can upgrade stock native registrations from 0.2.0 through 0.5.1. Both the old path and the installer marker must match, and the old native manifest must have its original digest. The marker is the SHA-256 of the embedded `files.zip`. For [Drachenohr 0.5.1](https://github.com/projectaloysia/drachensinn/releases/tag/v0.5.1), the published installer SHA-256 is `a553abd3d0e2480b13af21b8d09907d2f7c8ce2a83600a9e23c009a0b5dbdc04` and the verified embedded ZIP digest is `BD5F25D6D139D2ABA46D15CA1B3D628B2079EA71BC8613FE2854E7AD4FBAB95A`. There was no 0.6.0 Windows installer.

When explicitly requested, Codex registration supports stock installations from 0.1.0 through 0.5.1. The server retains its name `drachenohr`. The migration replaces only the verified command and argument paths of an enabled default entry. It preserves comments and unrelated settings, checks the result with the Codex CLI and restores the original file if verification fails and the file has not changed again. Previous installations, pairing keys, customized and disabled entries are preserved.

| Explicit unattended command | Effect |
| --- | --- |
| `--quiet` or `--quiet --browser` | Extract Browser only. |
| `--quiet --companion` | Install Companion, including the per-user native host and shortcuts. The legacy `--skip-codex` flag is also accepted. |
| `--quiet --companion --register-codex` | Install Companion and request Codex registration or migration. |

Exit code 0 means success, 1 indicates failure or invalid options, 3 means the requested Codex setup requires manual attention and 4 indicates incomplete shortcuts. See [Windows.txt](Windows.txt) for manual setup, usage and removal.
