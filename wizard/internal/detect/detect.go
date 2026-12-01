// Package detect checks whether prerequisite software (Docker, Tailscale)
// is already present on the machine, so the wizard can skip steps the user
// has already done and only prompt for what's actually missing.
package detect

import (
	"context"
	"os/exec"
	"runtime"
	"strings"
	"time"
)

type ToolStatus struct {
	Installed bool   `json:"installed"`
	Running   bool   `json:"running"`
	Detail    string `json:"detail"`
	// Reason is empty except for specific, actionable failure modes the
	// frontend needs to render differently from the generic message —
	// today that's "wsl2_not_ready" (see checkWSL2Ready).
	Reason string `json:"reason,omitempty"`
}

type Report struct {
	Docker        ToolStatus `json:"docker"`
	Tailscale     ToolStatus `json:"tailscale"`
	TailscaleIPv4 string     `json:"tailscaleIPv4,omitempty"`
}

func run(ctx context.Context, name string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	out, err := cmd.CombinedOutput()
	return strings.TrimSpace(string(out)), err
}

// CheckDocker distinguishes "not installed" from "installed but the daemon
// isn't running" — those need different instructions shown to the user.
// On Windows it goes one step further: Docker Desktop installed but its
// WSL2 backend not set up is a distinct, common failure mode (confirmed
// firsthand: it needs an admin-elevated `wsl --install` plus a restart,
// neither of which this wizard can do on the user's behalf), so it gets
// its own Reason rather than the generic "is Docker Desktop running?"
// message.
func CheckDocker() ToolStatus {
	if _, err := exec.LookPath("docker"); err != nil {
		return ToolStatus{Installed: false, Running: false, Detail: "Docker command not found"}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	out, err := run(ctx, "docker", "info", "--format", "{{.ServerVersion}}")
	if err != nil {
		if runtime.GOOS == "windows" && !wsl2Ready() {
			return ToolStatus{
				Installed: true,
				Running:   false,
				Reason:    "wsl2_not_ready",
				Detail:    "Docker Desktop is installed, but its WSL2 backend isn't set up yet.",
			}
		}
		return ToolStatus{Installed: true, Running: false, Detail: "Docker is installed but the daemon isn't responding. Is Docker Desktop running?"}
	}
	return ToolStatus{Installed: true, Running: true, Detail: "Docker Engine " + out}
}

// wsl2Ready checks exit status only, not `wsl.exe`'s text output: that
// output is sometimes emitted as UTF-16LE when redirected (a known quirk),
// which breaks naive substring matching. A clean exit means WSL is set up;
// a non-zero exit (or the command not existing at all, effectively a no-op
// here) means it isn't.
func wsl2Ready() bool {
	if _, err := exec.LookPath("wsl"); err != nil {
		return true // no wsl.exe at all -- don't block on a signal we can't read
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return exec.CommandContext(ctx, "wsl", "--status").Run() == nil
}

// CheckTailscale is best-effort: it only recognizes Tailscale specifically.
// Any other remote-access choice (ZeroTier, Netbird, self-hosted WireGuard,
// a reverse proxy, etc.) is presented to the user as a manual step instead
// of something we try to auto-detect.
func CheckTailscale() ToolStatus {
	if _, err := exec.LookPath("tailscale"); err != nil {
		return ToolStatus{Installed: false, Running: false, Detail: "Tailscale command not found"}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	out, err := run(ctx, "tailscale", "status")
	if err != nil {
		return ToolStatus{Installed: true, Running: false, Detail: "Tailscale is installed but not connected/logged in"}
	}
	return ToolStatus{Installed: true, Running: true, Detail: out}
}

func Detect() Report {
	ts := CheckTailscale()
	report := Report{
		Docker:    CheckDocker(),
		Tailscale: ts,
	}
	if ts.Running {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if ip, err := run(ctx, "tailscale", "ip", "-4"); err == nil {
			report.TailscaleIPv4 = ip
		}
	}
	return report
}
