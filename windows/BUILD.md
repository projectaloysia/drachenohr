# Drachenohr Companion 0.2.0 for Windows x64

Use a Git checkout of the 0.2.0 release with PowerShell 7, .NET Framework 4.8, Git, Node.js 22.14 or newer and npm. Run from the repository root.

```powershell
pwsh -NoProfile -File windows/Build.ps1
pwsh -NoProfile -File windows/Test.ps1
```

The build reads tracked files under `extension/`, `src/` and `demo/` from the working tree. Start from a clean checkout for releases. The two WAVs, answer key, manifests and user documentation are included explicitly. MakePayload.ps1 checks both hashes from [Node.js 24.24.0](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt), verifies the OpenJS Foundation Authenticode signature and installs lockfile-pinned production packages with lifecycle scripts disabled. Build.ps1 uses the .NET Framework C# compiler for the assistant, the [Chrome Native Messaging host](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) and the per-user installer. Each run stages new files under `.local/v020/` and reuses the download cache. The installer is unsigned. Compiler metadata may differ across builds.

The single executable is `.local/v020/release/Drachenohr-Companion-0.2.0-windows-x64.exe`. Test.ps1 checks both extraction modes and verifies files on repeat, including paths with spaces and Chinese characters. It checks the host manifest, missing Codex and bypass behavior. When codex.exe is on PATH it also checks fresh registration, migration and conflict preservation using a separate test home. Tests leave the generated files under `.local/v020/`. They do not register the host, create shortcuts, load an extension or start a real capture. Test the native protocol with the repository's npm tests.

## Installer behavior

Browser mode only extracts extension files and writes an install marker outside the extension. Chrome still requires the user to load the unpacked extension. Companion mode additionally registers the fixed extension ID for the current user's Chrome profile via HKCU, creates desktop and Start menu shortcuts and offers Codex registration. Existing 0.1 files and pairing keys are left intact. Migration updates only a default, enabled Codex entry that references a marked 0.1 installation and has the expected command and argument shape. Manual setup, compatibility mode and removal are covered in [Windows.txt](Windows.txt).

For automated installation, use `--quiet`. With no extra option, discovery of a Codex CLI selects Companion and otherwise the installer selects Browser. Use `--quiet --browser` to force just the extension. Use `--quiet --companion` for the local bridge with automatic Codex detection, or add `--skip-codex` to omit Codex configuration. An exit code of 0 means the selected installation succeeded. Code 1 indicates failure, 3 indicates the requested Codex integration requires manual attention and 4 indicates incomplete shortcuts.
