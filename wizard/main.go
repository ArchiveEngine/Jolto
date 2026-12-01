// Command shortsvaultwizard is a self-contained setup wizard for the
// Shorts Vault stack. It has no dependency beyond Docker: it embeds its
// own web UI, serves it on localhost, and opens the user's browser to it.
package main

import (
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"

	"shortsvaultwizard/internal/compose"
	"shortsvaultwizard/internal/configgen"
	"shortsvaultwizard/internal/detect"
	"shortsvaultwizard/internal/google"
)

//go:embed web
var webFiles embed.FS

const addr = "127.0.0.1:7891"

func main() {
	sub, err := fs.Sub(webFiles, "web")
	if err != nil {
		log.Fatal(err)
	}

	mux := http.NewServeMux()
	mux.Handle("/", http.FileServer(http.FS(sub)))
	mux.HandleFunc("/api/detect", handleDetect)
	mux.HandleFunc("/api/repo", handleRepo)
	mux.HandleFunc("/api/setup-status", handleSetupStatus)
	mux.HandleFunc("/api/generate", handleGenerate)
	mux.HandleFunc("/api/launch", handleLaunch)
	mux.HandleFunc("/api/launch/status", handleLaunchStatus)
	mux.HandleFunc("/api/google/config", handleGoogleConfig)
	mux.HandleFunc("/api/google/status", handleGoogleStatus)
	mux.HandleFunc("/api/google/connect", handleGoogleConnect)
	mux.HandleFunc("/api/google/disconnect", handleGoogleDisconnect)
	mux.HandleFunc("/api/google/subscriptions", handleGoogleSubscriptions)
	mux.HandleFunc("/oauth/callback", handleOAuthCallback)

	url := "http://" + addr
	log.Printf("Shorts Vault Wizard running at %s", url)
	go openBrowser(url)

	log.Fatal(http.ListenAndServe(addr, mux))
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("writeJSON: %v", err)
	}
}

func handleDetect(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, detect.Detect())
}

func handleRepo(w http.ResponseWriter, r *http.Request) {
	root, err := configgen.FindRepoRoot()
	if err != nil {
		writeJSON(w, map[string]any{"found": false, "error": err.Error()})
		return
	}
	writeJSON(w, map[string]any{"found": true, "repoPath": root})
}

func handleSetupStatus(w http.ResponseWriter, r *http.Request) {
	repoPath := r.URL.Query().Get("repoPath")
	_, err := os.Stat(filepath.Join(repoPath, ".env"))
	writeJSON(w, map[string]any{"setupComplete": err == nil})
}

func handleGenerate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST required", http.StatusMethodNotAllowed)
		return
	}
	var a configgen.Answers
	if err := json.NewDecoder(r.Body).Decode(&a); err != nil {
		writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if err := configgen.Generate(a); err != nil {
		writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, map[string]any{"ok": true})
}

func handleLaunch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST required", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		RepoPath string `json:"repoPath"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	compose.Launch(body.RepoPath)
	writeJSON(w, map[string]any{"ok": true})
}

func handleLaunchStatus(w http.ResponseWriter, r *http.Request) {
	job := compose.Current()
	if job == nil {
		writeJSON(w, map[string]any{"started": false})
		return
	}
	output, done, errMsg := job.Status()
	writeJSON(w, map[string]any{
		"started": true,
		"output":  output,
		"done":    done,
		"error":   errMsg,
	})
}

func handleGoogleConfig(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST required", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		RepoPath     string `json:"repoPath"`
		ClientID     string `json:"clientId"`
		ClientSecret string `json:"clientSecret"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	err := google.SaveClientConfig(body.RepoPath, google.Config{
		ClientID:     body.ClientID,
		ClientSecret: body.ClientSecret,
	})
	if err != nil {
		writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, map[string]any{"ok": true})
}

func handleGoogleStatus(w http.ResponseWriter, r *http.Request) {
	repoPath := r.URL.Query().Get("repoPath")
	connected, accountName, hasConfig, err := google.Status(repoPath)
	if err != nil {
		writeJSON(w, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, map[string]any{
		"connected":   connected,
		"accountName": accountName,
		"hasConfig":   hasConfig,
	})
}

func handleGoogleConnect(w http.ResponseWriter, r *http.Request) {
	repoPath := r.URL.Query().Get("repoPath")
	redirectURI := "http://" + addr + "/oauth/callback"
	authURL, err := google.AuthURL(repoPath, redirectURI, repoPath)
	if err != nil {
		writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, map[string]any{"ok": true, "url": authURL})
}

func handleGoogleDisconnect(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST required", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		RepoPath string `json:"repoPath"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if err := google.Disconnect(body.RepoPath); err != nil {
		writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, map[string]any{"ok": true})
}

func handleGoogleSubscriptions(w http.ResponseWriter, r *http.Request) {
	repoPath := r.URL.Query().Get("repoPath")
	subs, err := google.Subscriptions(repoPath)
	if err != nil {
		writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, map[string]any{"ok": true, "subscriptions": subs})
}

func handleOAuthCallback(w http.ResponseWriter, r *http.Request) {
	code := r.URL.Query().Get("code")
	repoPath := r.URL.Query().Get("state")
	oauthErr := r.URL.Query().Get("error")

	redirectURI := "http://" + addr + "/oauth/callback"

	w.Header().Set("Content-Type", "text/html")
	if oauthErr != "" {
		fmt.Fprintf(w, oauthCallbackPage(false, "Google reported: "+oauthErr))
		return
	}
	if err := google.HandleCallback(repoPath, code, redirectURI); err != nil {
		fmt.Fprintf(w, oauthCallbackPage(false, err.Error()))
		return
	}
	fmt.Fprintf(w, oauthCallbackPage(true, ""))
}

func oauthCallbackPage(ok bool, errMsg string) string {
	msg := "Connected. You can close this tab and go back to the wizard."
	if !ok {
		msg = "Something went wrong connecting your Google account: " + errMsg
	}
	return fmt.Sprintf(`<!DOCTYPE html><html><body style="font-family:sans-serif;padding:40px;text-align:center;">
<p>%s</p>
<script>setTimeout(function(){ window.close(); }, 2000);</script>
</body></html>`, msg)
}

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	if err := cmd.Start(); err != nil {
		log.Printf("couldn't open browser automatically, open %s manually (%v)", url, err)
	}
}
