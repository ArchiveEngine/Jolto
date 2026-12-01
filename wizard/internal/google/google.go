// Package google implements a minimal OAuth2 code flow against Google's
// endpoints (no external dependency — just net/http + encoding/json) so a
// household can optionally connect their own YouTube account and import
// their subscriptions as a starting point for Pinchflat's approved-channel
// list. This is entirely opt-in: nothing here runs unless the user chooses
// to configure a Client ID/Secret and connect an account.
package google

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	authURL   = "https://accounts.google.com/o/oauth2/v2/auth"
	tokenURL  = "https://oauth2.googleapis.com/token"
	revokeURL = "https://oauth2.googleapis.com/revoke"
	scope     = "https://www.googleapis.com/auth/youtube.readonly"
)

type Config struct {
	ClientID     string `json:"clientId"`
	ClientSecret string `json:"clientSecret"`
}

type Tokens struct {
	AccessToken  string    `json:"accessToken"`
	RefreshToken string    `json:"refreshToken"`
	Expiry       time.Time `json:"expiry"`
}

type State struct {
	Config      Config `json:"config"`
	Tokens      Tokens `json:"tokens"`
	AccountName string `json:"accountName"`
}

type Subscription struct {
	ChannelID string `json:"channelId"`
	Title     string `json:"title"`
	Thumbnail string `json:"thumbnail"`
	URL       string `json:"url"`
}

var mu sync.Mutex

// state.json lives outside anything Docker or the config generator touch,
// and outside version control (see .gitignore) — it holds a refresh token,
// which is a live credential.
func statePath(repoPath string) string {
	return filepath.Join(repoPath, ".wizard-data", "google.json")
}

func readState(repoPath string) (State, error) {
	data, err := os.ReadFile(statePath(repoPath))
	if err != nil {
		if os.IsNotExist(err) {
			return State{}, nil
		}
		return State{}, err
	}
	var s State
	if err := json.Unmarshal(data, &s); err != nil {
		return State{}, err
	}
	return s, nil
}

func writeState(repoPath string, s State) error {
	dir := filepath.Join(repoPath, ".wizard-data")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(statePath(repoPath), data, 0600)
}

// Status reports connection state without exposing the tokens themselves.
func Status(repoPath string) (connected bool, accountName string, hasConfig bool, err error) {
	mu.Lock()
	defer mu.Unlock()
	s, err := readState(repoPath)
	if err != nil {
		return false, "", false, err
	}
	return s.Tokens.RefreshToken != "", s.AccountName, s.Config.ClientID != "" && s.Config.ClientSecret != "", nil
}

func SaveClientConfig(repoPath string, cfg Config) error {
	mu.Lock()
	defer mu.Unlock()
	s, err := readState(repoPath)
	if err != nil {
		return err
	}
	s.Config = cfg
	return writeState(repoPath, s)
}

func Disconnect(repoPath string) error {
	mu.Lock()
	defer mu.Unlock()
	s, err := readState(repoPath)
	if err != nil {
		return err
	}
	if s.Tokens.AccessToken != "" {
		_ = revoke(s.Tokens.AccessToken)
	}
	s.Tokens = Tokens{}
	s.AccountName = ""
	return writeState(repoPath, s)
}

// AuthURL builds the consent-screen URL. redirectURI is a loopback address
// on the wizard's own local server — Google's "Desktop app" OAuth client
// type accepts any loopback port without pre-registering it. state round
// trips repoPath through Google so the callback knows which repo's
// google.json to write to.
func AuthURL(repoPath, redirectURI, state string) (string, error) {
	mu.Lock()
	s, err := readState(repoPath)
	mu.Unlock()
	if err != nil {
		return "", err
	}
	if s.Config.ClientID == "" {
		return "", fmt.Errorf("no Google Client ID configured yet")
	}

	v := url.Values{}
	v.Set("client_id", s.Config.ClientID)
	v.Set("redirect_uri", redirectURI)
	v.Set("response_type", "code")
	v.Set("scope", scope)
	v.Set("access_type", "offline")
	v.Set("prompt", "consent")
	v.Set("state", state)
	return authURL + "?" + v.Encode(), nil
}

// HandleCallback exchanges the authorization code for tokens, fetches the
// connected account's display name, and persists everything.
func HandleCallback(repoPath, code, redirectURI string) error {
	mu.Lock()
	defer mu.Unlock()

	s, err := readState(repoPath)
	if err != nil {
		return err
	}
	if s.Config.ClientID == "" || s.Config.ClientSecret == "" {
		return fmt.Errorf("no Google Client ID/Secret configured yet")
	}

	form := url.Values{}
	form.Set("code", code)
	form.Set("client_id", s.Config.ClientID)
	form.Set("client_secret", s.Config.ClientSecret)
	form.Set("redirect_uri", redirectURI)
	form.Set("grant_type", "authorization_code")

	var tokenResp struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
		ExpiresIn    int    `json:"expires_in"`
		Error        string `json:"error"`
		ErrorDesc    string `json:"error_description"`
	}
	if err := postForm(tokenURL, form, &tokenResp); err != nil {
		return err
	}
	if tokenResp.Error != "" {
		return fmt.Errorf("%s: %s", tokenResp.Error, tokenResp.ErrorDesc)
	}

	s.Tokens.AccessToken = tokenResp.AccessToken
	if tokenResp.RefreshToken != "" {
		s.Tokens.RefreshToken = tokenResp.RefreshToken
	}
	s.Tokens.Expiry = time.Now().Add(time.Duration(tokenResp.ExpiresIn) * time.Second)

	name, err := fetchAccountName(s.Tokens.AccessToken)
	if err != nil {
		return err
	}
	s.AccountName = name

	return writeState(repoPath, s)
}

func ensureAccessToken(repoPath string) (string, error) {
	mu.Lock()
	defer mu.Unlock()

	s, err := readState(repoPath)
	if err != nil {
		return "", err
	}
	if s.Tokens.RefreshToken == "" {
		return "", fmt.Errorf("not connected to a Google account yet")
	}
	if time.Now().Before(s.Tokens.Expiry.Add(-1 * time.Minute)) {
		return s.Tokens.AccessToken, nil
	}

	form := url.Values{}
	form.Set("client_id", s.Config.ClientID)
	form.Set("client_secret", s.Config.ClientSecret)
	form.Set("refresh_token", s.Tokens.RefreshToken)
	form.Set("grant_type", "refresh_token")

	var tokenResp struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int    `json:"expires_in"`
		Error       string `json:"error"`
		ErrorDesc   string `json:"error_description"`
	}
	if err := postForm(tokenURL, form, &tokenResp); err != nil {
		return "", err
	}
	if tokenResp.Error != "" {
		return "", fmt.Errorf("%s: %s", tokenResp.Error, tokenResp.ErrorDesc)
	}

	s.Tokens.AccessToken = tokenResp.AccessToken
	s.Tokens.Expiry = time.Now().Add(time.Duration(tokenResp.ExpiresIn) * time.Second)
	if err := writeState(repoPath, s); err != nil {
		return "", err
	}
	return s.Tokens.AccessToken, nil
}

// Subscriptions fetches the connected account's full subscription list.
// This is the only place this package touches the caller's actual YouTube
// data, and it's read-only (youtube.readonly scope).
func Subscriptions(repoPath string) ([]Subscription, error) {
	token, err := ensureAccessToken(repoPath)
	if err != nil {
		return nil, err
	}

	var subs []Subscription
	pageToken := ""
	for {
		v := url.Values{}
		v.Set("part", "snippet")
		v.Set("mine", "true")
		v.Set("maxResults", "50")
		if pageToken != "" {
			v.Set("pageToken", pageToken)
		}
		req, err := http.NewRequest("GET", "https://www.googleapis.com/youtube/v3/subscriptions?"+v.Encode(), nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+token)

		var resp struct {
			Items []struct {
				Snippet struct {
					Title      string `json:"title"`
					Thumbnails struct {
						Default struct {
							URL string `json:"url"`
						} `json:"default"`
					} `json:"thumbnails"`
					ResourceID struct {
						ChannelID string `json:"channelId"`
					} `json:"resourceId"`
				} `json:"snippet"`
			} `json:"items"`
			NextPageToken string `json:"nextPageToken"`
			Error         *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if err := doJSON(req, &resp); err != nil {
			return nil, err
		}
		if resp.Error != nil {
			return nil, fmt.Errorf("YouTube API error: %s", resp.Error.Message)
		}
		for _, item := range resp.Items {
			cid := item.Snippet.ResourceID.ChannelID
			subs = append(subs, Subscription{
				ChannelID: cid,
				Title:     item.Snippet.Title,
				Thumbnail: item.Snippet.Thumbnails.Default.URL,
				URL:       "https://www.youtube.com/channel/" + cid,
			})
		}
		if resp.NextPageToken == "" {
			break
		}
		pageToken = resp.NextPageToken
	}
	return subs, nil
}

func postForm(endpoint string, form url.Values, out any) error {
	req, err := http.NewRequest("POST", endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	return doJSON(req, out)
}

func doJSON(req *http.Request, out any) error {
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return err
	}
	return json.Unmarshal(body, out)
}

func fetchAccountName(accessToken string) (string, error) {
	req, err := http.NewRequest("GET", "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)

	var resp struct {
		Items []struct {
			Snippet struct {
				Title string `json:"title"`
			} `json:"snippet"`
		} `json:"items"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := doJSON(req, &resp); err != nil {
		return "", err
	}
	if resp.Error != nil {
		return "", fmt.Errorf("YouTube API error: %s", resp.Error.Message)
	}
	if len(resp.Items) == 0 {
		return "Connected account", nil
	}
	return resp.Items[0].Snippet.Title, nil
}

func revoke(token string) error {
	v := url.Values{}
	v.Set("token", token)
	req, err := http.NewRequest("POST", revokeURL+"?"+v.Encode(), nil)
	if err != nil {
		return err
	}
	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	return nil
}
