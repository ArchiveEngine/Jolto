package detect

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

// Verifies wsl2Ready() reacts to wsl.exe's exit code, without touching the
// real Docker daemon (which is genuinely healthy on this dev machine and
// shouldn't be stopped just to exercise this one code path).
func TestWSL2ReadyReactsToExitCode(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("Windows-only check")
	}

	dir := t.TempDir()
	writeFakeWSL(t, dir, 1) // simulate "not installed"
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	if wsl2Ready() {
		t.Error("expected wsl2Ready() to be false when wsl.exe exits non-zero")
	}

	writeFakeWSL(t, dir, 0) // simulate "installed and healthy"
	if !wsl2Ready() {
		t.Error("expected wsl2Ready() to be true when wsl.exe exits 0")
	}
}

func writeFakeWSL(t *testing.T, dir string, exitCode int) {
	t.Helper()
	script := "@echo off\r\nexit /b " + string(rune('0'+exitCode)) + "\r\n"
	if err := os.WriteFile(filepath.Join(dir, "wsl.bat"), []byte(script), 0755); err != nil {
		t.Fatal(err)
	}
}
