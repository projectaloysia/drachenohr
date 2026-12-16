# Drachenohr Companion 0.4.1 for Windows x64

Use a Git checkout of the 0.4.1 release with PowerShell 7, .NET Framework 4.8, Git, Node.js 22.14 or newer and npm. Run from the repository root.

```powershell
pwsh -NoProfile -File windows/Build.ps1
pwsh -NoProfile -File windows/Test.ps1
```

The build reads tracked files under `extension/`, `src/` and `demo/` from the working tree. Start from a clean checkout for releases. The two WAVs, answer key, manifests and user documentation are included explicitly. MakePayload.ps1 checks both hashes from [Node.js 24.24.0](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt), verifies the OpenJS Foundation Authenticode signature and installs lockfile-pinned production packages with lifecycle scripts disabled. Build.ps1 uses the .NET Framework C# compiler for the assistant, the [Chrome Native Messaging host](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) and the per-user installer. Each run stages new files under `.local/v041/` and reuses the download cache. The installer is unsigned. Compiler metadata may differ across builds.

The executable is `.local/v041/release/Drachenohr-Companion-0.4.1-windows-x64.exe`. Test.ps1 checks both extraction modes and repeat verification, including paths with spaces and Chinese characters. It tests the packaged recording modules, partial and recent audio extraction, the 5, 15, 30, 60, 120, 180 and 300 second presets, the 30 second default, host manifest and migration checks, missing Codex and bypass behavior. When codex.exe is on PATH it also checks fresh registration, migration from 0.1.0, 0.2.0, 0.2.1, 0.3.0 and 0.4.0, preservation of comments, unrelated tables and conflicts using a separate test home. Test files remain under `.local/v041/`. Tests do not register the host, create shortcuts, load an extension or start a real capture. Test the native protocol and recording lifecycle with the repository's npm tests. For the two-scene, 24-second demo, set the extension duration to 5 seconds.

## Installer behavior

Browser mode only extracts extension files and writes an install marker outside the extension. Chrome still requires the user to load the unpacked extension. On-demand recording starts after the user selects a tab and permits audio sharing. A 15-minute session holds the latest five minutes in memory. By default, clips requested by the same conversation are attached to the draft automatically. Users can require confirmation for each clip. Stopping preserves the buffer without attaching it. Closing the session clears it. The site may upload an attachment immediately, and users send their own messages.

Timed listening is still available. Global listening is off by default. Enabling it adds an editable instruction to the next draft in each new or existing ChatGPT conversation. Each timed request then requires confirmation. A newly authorized timed recording is attached to the draft when complete unless the user chooses to preview it first.

Companion mode additionally registers the fixed extension ID for the current Windows user via HKCU, creates versioned desktop and Start menu shortcuts and offers Codex registration. Previous installations and pairing keys are kept. Migration updates only an enabled, default Codex entry pointing to the official 0.1.0, 0.2.0, 0.2.1, 0.3.0 or 0.4.0 installation. The marker must match the SHA-256 of the embedded files.zip in the corresponding published installer. A 0.2.0, 0.2.1, 0.3.0 or 0.4.0 host registration can migrate only from its exact original location with that marker and the original manifest digest. Existing unrelated registrations are preserved.

Fresh registrations use the Codex CLI. For a recognized upgrade the installer replaces only the two verified path literals in the default TOML table. It preserves inline and standalone comments, whitespace, line endings and unrelated settings. It rechecks the result with the CLI and restores the original bytes if verification fails and the file has not changed again. Customized or disabled entries are left in place. Manual setup, compatibility mode and removal are covered in [Windows.txt](Windows.txt).

For automated installation, use `--quiet`. With no extra option, discovery of a Codex CLI selects Companion and otherwise the installer selects Browser. Use `--quiet --browser` to force just the extension. Use `--quiet --companion` for the local bridge with automatic Codex detection, or add `--skip-codex` to omit Codex configuration. An exit code of 0 means the selected installation succeeded. Code 1 indicates failure, 3 indicates the requested Codex integration requires manual attention and 4 indicates incomplete shortcuts.
