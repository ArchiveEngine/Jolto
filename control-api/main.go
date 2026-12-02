// control-api is the one write-capable surface in the Shorts Vault stack.
// webdav (see webdav/config.yml.example) is deliberately read-only, so
// parent-editable state -- whether the channel picker is on, which
// channels are disabled, which videos are hidden -- lives in a plain
// settings.json file in the downloads folder, and this is the only thing
// allowed to write it. Both player apps (kid + parent) read it read-only
// through webdav, same as manifest.json/config.json.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const settingsPath = "/downloads/settings.json"
const pinchflatDBPath = "/pinchflat-db/pinchflat.db"

// pinchflatBaseURL is reached container-to-container over the compose
// network, never through a host-mapped port.
var pinchflatBaseURL = envOr("PINCHFLAT_INTERNAL_URL", "http://pinchflat:8945")

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

var csrfTokenRe = regexp.MustCompile(`<meta name="csrf-token" content="([^"]+)"`)

// cutoffModeRe matches every DefaultCutoffMode value the parent app's
// slider can produce -- "today", "all", "custom" (paired with
// DefaultCutoffDate), or a relative offset like "3d"/"2w"/"6mo"/"1y".
var cutoffModeRe = regexp.MustCompile(`^(today|all|custom|\d+(d|w|mo|y))$`)

// cutoffDateForMode computes the actual download_cutoff_date for a
// relative DefaultCutoffMode, relative to *now* -- i.e. the day the
// channel calling this happens to be first seen, not the day the parent
// set the slider. That keeps "1 month back" meaning the same thing for
// every new channel discovered from here on, rather than a date that goes
// stale the moment it's computed. "all" (or any unrecognized/legacy
// value, including "" and the field's own former "none") and "custom"
// both return ok=false -- "custom" is handled by the caller instead,
// since it needs DefaultCutoffDate, not a computed offset.
func cutoffDateForMode(mode string) (date string, ok bool) {
	now := time.Now()
	if mode == "today" {
		return now.Format("2006-01-02"), true
	}
	if n, err := strconv.Atoi(strings.TrimSuffix(mode, "d")); err == nil && strings.HasSuffix(mode, "d") {
		return now.AddDate(0, 0, -n).Format("2006-01-02"), true
	}
	if n, err := strconv.Atoi(strings.TrimSuffix(mode, "w")); err == nil && strings.HasSuffix(mode, "w") {
		return now.AddDate(0, 0, -7*n).Format("2006-01-02"), true
	}
	if n, err := strconv.Atoi(strings.TrimSuffix(mode, "mo")); err == nil && strings.HasSuffix(mode, "mo") {
		return now.AddDate(0, -n, 0).Format("2006-01-02"), true
	}
	if n, err := strconv.Atoi(strings.TrimSuffix(mode, "y")); err == nil && strings.HasSuffix(mode, "y") {
		return now.AddDate(-n, 0, 0).Format("2006-01-02"), true
	}
	return "", false
}

// resolveCutoffDate turns a mode ("today"/"Nd"/"Nw"/"Nmo"/"Ny"/"all"/
// "custom") plus a paired literal date (only meaningful when mode is
// "custom") into an actual download_cutoff_date. ok=false for "all" or
// anything unrecognized means "no cutoff at all" -- the caller just
// leaves download_cutoff_date untouched in that case, same as every other
// optional field here.
func resolveCutoffDate(mode, customDate string) (string, bool) {
	if mode == "custom" {
		if customDate == "" {
			return "", false
		}
		return customDate, true
	}
	return cutoffDateForMode(mode)
}

// literalDateRe matches a plain "YYYY-MM-DD" -- what a .cutoff-date
// override file (see channelCutoffOverride) contains instead of a
// relative mode string when a parent wants one specific channel pinned to
// an exact date rather than an offset from whenever it's first seen.
var literalDateRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// throughputLimitRe matches the yt-dlp --limit-rate format Pinchflat's own
// Settings page uses for download_throughput_limit (placeholder "4.2M" on
// that page): a plain number, optionally decimal, optionally suffixed with
// K or M (case-insensitive). Empty string (no limit) is checked separately
// by the caller, not by this pattern.
var throughputLimitRe = regexp.MustCompile(`(?i)^\d+(\.\d+)?[KM]?$`)

// seasonDirRe recognizes Pinchflat's own season-folder naming
// ("Season 2020", case-insensitive) -- mirrors generate.sh's own
// resolve_channel_dir, which strips exactly this one level to get from a
// video's directory up to its channel's own directory.
var seasonDirRe = regexp.MustCompile(`(?i)^season\s+\d+$`)

const channelCutoffOverrideFilename = ".cutoff-date"

// channelDirFromMediaPath derives a channel's own on-disk directory from
// one of its video's media_filepath (already an absolute "/downloads/..."
// path -- the same convention lookupPinchflatMedia already relies on),
// stripping a trailing season subfolder if present. Same logic as
// generate.sh's resolve_channel_dir, kept in sync with it deliberately --
// see docs/LEGACY_SHORTS_VAULT.md "Per-channel disk limits" for the .quota-gb file this
// mirrors.
func channelDirFromMediaPath(mediaFilepath string) string {
	dir := filepath.Dir(mediaFilepath)
	if seasonDirRe.MatchString(filepath.Base(dir)) {
		dir = filepath.Dir(dir)
	}
	return dir
}

// channelDownloadsDir finds a channel's own on-disk directory for reading
// its .cutoff-date override file. Prefers deriving it from an existing
// download (works regardless of whatever media-profile folder layout
// Pinchflat happens to use), falling back to "shows/<channel>" -- the
// only layout this project's single (TV show) media profile has ever
// produced -- for a genuinely brand-new source with nothing downloaded
// yet, since a parent wanting to pre-place an override needs to know
// where to put it before that first download happens.
func channelDownloadsDir(sourceID int, channel string) string {
	query := fmt.Sprintf(
		"SELECT media_filepath FROM media_items WHERE source_id = %d AND media_filepath IS NOT NULL AND media_filepath != '' LIMIT 1;",
		sourceID,
	)
	out, err := exec.Command("sqlite3", "-readonly", pinchflatDBPath, query).Output()
	if err == nil {
		if path := strings.TrimSpace(string(out)); path != "" {
			return channelDirFromMediaPath(path)
		}
	}
	return filepath.Join("/downloads", "shows", channel)
}

// channelCutoffOverride reads a per-channel override for the "New channel
// initial catalog download" default -- the same dropped-text-file
// convention as manifest-generator's own .quota-gb (see docs/LEGACY_SHORTS_VAULT.md
// "Per-channel disk limits"), just for download_cutoff_date instead of a
// disk quota. Contents are either the same relative-mode grammar the
// global slider produces ("today"/"Nd"/"Nw"/"Nmo"/"Ny"/"all") or a literal
// "YYYY-MM-DD" date. Checked once, the same moment applyDefaultsToNewChannels
// considers this channel for the first time -- like every other Channel
// Default, it never re-applies to a channel that's already been seen.
func channelCutoffOverride(sourceID int, channel string) (string, bool) {
	dir := channelDownloadsDir(sourceID, channel)
	data, err := os.ReadFile(filepath.Join(dir, channelCutoffOverrideFilename))
	if err != nil {
		return "", false
	}
	value := strings.TrimSpace(string(data))
	if value == "" {
		return "", false
	}
	return value, true
}

type Settings struct {
	PickerEnabled    bool     `json:"pickerEnabled"`
	AllDefaultOrder  string   `json:"allDefaultOrder"`
	DisabledChannels []string `json:"disabledChannels"`
	HiddenVideos     []string `json:"hiddenVideos"`
	// Whether the home screen offers one combined feed instead of separate
	// Shorts/Videos tiles. Plain bool, not *bool -- false (mixing off, the
	// current split behavior) is already Go's zero value, same reasoning as
	// AutoAdvance below. Read by both player apps' loadFeed/loadAll; see
	// their renderHome for the actual layout switch.
	CombinedFeed bool `json:"combinedFeed"`
	// Pointer so normalize() can tell "absent from an older settings.json"
	// (nil -> defaults to true) apart from an explicit false, the same
	// problem DisabledChannels/HiddenVideos solve with a nil-slice check.
	LoopFeed *bool `json:"loopFeed"`
	// Same nil-vs-false reasoning as LoopFeed.
	StartMuted *bool `json:"startMuted"`
	// Same nil-vs-false reasoning as LoopFeed. Whether swiping back into a
	// paused feed (see goHome()/resumeFeed() in both player apps) resumes
	// playback automatically or leaves it paused for the kid to tap.
	ResumePlaying *bool `json:"resumePlaying"`
	// Global fallback for a channel's own min/max_duration_seconds (see
	// applyDefaultsToNewChannels) -- nil genuinely means "no default
	// configured," not "zero," so these stay *int rather than getting a
	// normalize()-forced value the way the bools above do.
	DefaultMinDurationSeconds *int `json:"defaultMinDurationSeconds"`
	DefaultMaxDurationSeconds *int `json:"defaultMaxDurationSeconds"`
	// Source IDs applyDefaultsToNewChannels has already considered, so a
	// channel only ever gets the global default applied once -- a parent
	// deliberately clearing a channel's own limit back to "no limit" later
	// must stick, not get silently re-filled on the next /api/channels
	// call. Same nil-vs-omitted-key reasoning as DisabledChannels/
	// HiddenVideos below.
	KnownChannelSourceIDs []int `json:"knownChannelSourceIds"`
	// Whether a video repeats itself forever (video.loop, the default --
	// false already matches Go's zero value, so unlike LoopFeed/StartMuted/
	// ResumePlaying above this needs no *bool/normalize() treatment) or
	// auto-advances to the next video in the feed once it ends.
	AutoAdvance bool `json:"autoAdvance"`
	// Global fallback for a channel's own title_filter_regex, same
	// one-time-on-new-channel semantics as DefaultMinDurationSeconds/
	// DefaultMaxDurationSeconds above. Plain string, not *string -- the
	// desired default ("no default filter") is "", which is already Go's
	// zero value, same reasoning as AutoAdvance.
	DefaultTitleFilterRegex string `json:"defaultTitleFilterRegex"`
	// Global fallback for a channel's own retention_period_days, same
	// one-time-on-new-channel semantics as DefaultMinDurationSeconds above.
	DefaultRetentionPeriodDays *int `json:"defaultRetentionPeriodDays"`
	// How a genuinely new channel (first seen by applyDefaultsToNewChannels)
	// gets its download_cutoff_date set, so it doesn't default to
	// Pinchflat's own behavior of grabbing the entire back catalog -- see
	// docs/LEGACY_SHORTS_VAULT.md "Per-channel disk limits". One of: "today"; a relative offset
	// "Nd"/"Nw"/"Nmo"/"Ny" (days/weeks/months/years back from the day the
	// channel is first seen -- see cutoffDateForMode); "all" (no cutoff,
	// full back catalog); or "custom" (the fixed calendar date in
	// DefaultCutoffDate below, not relative to first-seen at all).
	// Defaults to "1y" for a fresh install (see defaultSettings) rather
	// than the zero value -- unlike every other Default* field, "no
	// opinion yet" here is dangerous: Pinchflat's own default is to grab
	// a channel's entire back catalog, and a single prolific channel (see
	// docs/LEGACY_SHORTS_VAULT.md "Per-channel disk limits") can silently fill a parent's disk
	// before they ever notice. "" (still accepted, e.g. an existing
	// settings.json predating this field, or this field's own former
	// "none") is treated the same as "all" (no cutoff) by
	// cutoffDateForMode, since retroactively imposing a cutoff on an
	// install that already made an implicit choice would be its own
	// surprise. An existing channel is never touched by this regardless
	// of when the setting is changed.
	DefaultCutoffMode string `json:"defaultCutoffMode"`
	// "YYYY-MM-DD" -- only consulted when DefaultCutoffMode is "custom".
	// Plain string, not *string, same reasoning as DefaultTitleFilterRegex:
	// "no date chosen" is "", already Go's zero value.
	DefaultCutoffDate string `json:"defaultCutoffDate"`

	// ---- Layout: the parent app's "Layout" screen (player/app.js's
	// buildSlide renders all six from these) ----
	//
	// Position fields store a percent of the video frame (0-100), matching
	// the drag-and-drop editor's own coordinate system exactly -- what a
	// parent arranges is pixel-for-pixel what the kid sees, no separate
	// conversion step to drift out of sync. The icon elements (Mute,
	// Favorite, Pause) anchor from their CENTER point; the text elements
	// (Channel Label, Caption) anchor from their LEFT edge instead, growing
	// rightward/wrapping left-aligned -- see ChannelLabelPositionX's own
	// comment for why text needed a different anchor than icons. String
	// enum fields ("" also accepted, see each field) and
	// position fields left unset are resolved to a sensible default by the
	// player itself (same pattern as AllDefaultOrder's validate()-only
	// enforcement) rather than by this struct, EXCEPT where a field
	// already had a real, live default appearance in the player before
	// this feature existed (Mute, Channel Label) -- those use *bool/
	// *float64 + normalize() specifically so an existing settings.json
	// (nil/missing key) preserves that exact prior look on upgrade, the
	// same nil-vs-zero reasoning as LoopFeed/DefaultMinDurationSeconds
	// above. A brand-new element with no prior appearance (Scrub, Favorite,
	// Caption, Pause) has nothing to preserve, so it's a plain bool/string
	// (zero value "off"/"unset" is already the correct default) or a
	// pointer only where its *position* needs a non-zero starting point
	// the very first time a parent turns it on.
	LayoutPreset string `json:"layoutPreset"` // "clean"|"shorts"|"instagram"|"custom" -- purely which chip the parent's Layout screen highlights; the player never reads this, only the resolved per-element fields below

	ScrubEnabled    bool     `json:"scrubEnabled"`
	ScrubPositionY  *float64 `json:"scrubPositionY"`
	ScrubSeekMode   string   `json:"scrubSeekMode"`   // "both"|"drag"; "" -> player defaults to "both"
	ScrubVisibility string   `json:"scrubVisibility"` // "always"|"pause"; "" -> player defaults to "always"

	MuteEnabled    *bool    `json:"muteEnabled"`
	MutePositionX  *float64 `json:"mutePositionX"`
	MutePositionY  *float64 `json:"mutePositionY"`
	MuteVisibility string   `json:"muteVisibility"` // "" -> player defaults to "pause" (today's behavior)

	ChannelLabelEnabled     *bool    `json:"channelLabelEnabled"`
	ChannelLabelPositionX   *float64 `json:"channelLabelPositionX"`
	ChannelLabelPositionY   *float64 `json:"channelLabelPositionY"`
	ChannelLabelShowIcon    bool     `json:"channelLabelShowIcon"`    // false matches today (no icon shown)
	ChannelLabelOpenChannel bool     `json:"channelLabelOpenChannel"` // false matches today (no tap-to-navigate)
	ChannelLabelVisibility  string   `json:"channelLabelVisibility"`  // "" -> player defaults to "always" (today's behavior)

	// FavoriteEnabled/FavoriteConfirm predate the Layout screen itself
	// (see favoriteHandler below); Position/Visibility are new alongside
	// it, but Favorite was already off-by-default, so no prior on-by-
	// default look to preserve -- plain bool/string is enough, only the
	// position pointers need a starting default (see normalize()).
	FavoriteEnabled    bool     `json:"favoriteEnabled"`
	FavoritePositionX  *float64 `json:"favoritePositionX"`
	FavoritePositionY  *float64 `json:"favoritePositionY"`
	FavoriteConfirm    bool     `json:"favoriteConfirm"`
	FavoriteVisibility string   `json:"favoriteVisibility"` // "" -> player defaults to "always"

	CaptionEnabled    bool     `json:"captionEnabled"`
	CaptionPositionX  *float64 `json:"captionPositionX"`
	CaptionPositionY  *float64 `json:"captionPositionY"`
	CaptionSize       string   `json:"captionSize"`       // "small"|"medium"|"large"; "" -> "medium"
	CaptionVisibility string   `json:"captionVisibility"` // "" -> player defaults to "always"

	PauseEnabled    bool     `json:"pauseEnabled"`
	PausePositionX  *float64 `json:"pausePositionX"`
	PausePositionY  *float64 `json:"pausePositionY"`
	PauseVisibility string   `json:"pauseVisibility"` // "" -> player defaults to "pause"
}

func defaultSettings() Settings {
	loopFeed := true
	startMuted := true
	resumePlaying := true
	return Settings{
		PickerEnabled:         true,
		AllDefaultOrder:       "shuffle",
		DisabledChannels:      []string{},
		HiddenVideos:          []string{},
		LoopFeed:              &loopFeed,
		StartMuted:            &startMuted,
		ResumePlaying:         &resumePlaying,
		KnownChannelSourceIDs: []int{},
		// Unlike every other Default* field, this one isn't left at its
		// zero value -- see the field's own doc comment on why "no
		// opinion yet" is the dangerous choice here, not the safe one.
		DefaultCutoffMode: "1y",
	}
}

// Guards all access to settingsPath -- a GET racing a PUT should never see
// a half-written file.
var mu sync.Mutex

// writeSettingsAtomic writes to a temp file in the same directory then
// renames over the target, same tmp+rename pattern
// manifest-generator/generate.sh already uses for config.json, so a
// concurrent reader (webdav, or this process's own GET handler) never
// observes a partially-written file.
func writeSettingsAtomic(s Settings) error {
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	tmp := settingsPath + ".tmp"
	if err := os.WriteFile(tmp, data, 0644); err != nil {
		return err
	}
	return os.Rename(tmp, settingsPath)
}

func readSettings() (Settings, error) {
	data, err := os.ReadFile(settingsPath)
	if os.IsNotExist(err) {
		s := defaultSettings()
		// Fills in the Layout position/enabled pointers below -- kept in
		// normalize() rather than duplicated here, so a fresh install and
		// an older settings.json missing these fields resolve to exactly
		// the same values from one place.
		normalize(&s)
		if werr := writeSettingsAtomic(s); werr != nil {
			return Settings{}, werr
		}
		return s, nil
	}
	if err != nil {
		return Settings{}, err
	}
	var s Settings
	if err := json.Unmarshal(data, &s); err != nil {
		return Settings{}, err
	}
	normalize(&s)
	return s, nil
}

// normalize ensures the array fields are never null in the JSON this
// service hands back -- absent keys or an explicit `null` in a PUT body
// both decode to a nil slice, which encodes as `null`, not `[]`, and the
// player apps expect an array they can .includes()/.filter() without a
// null check.
func normalize(s *Settings) {
	if s.DisabledChannels == nil {
		s.DisabledChannels = []string{}
	}
	if s.HiddenVideos == nil {
		s.HiddenVideos = []string{}
	}
	if s.LoopFeed == nil {
		def := true
		s.LoopFeed = &def
	}
	if s.StartMuted == nil {
		def := true
		s.StartMuted = &def
	}
	if s.ResumePlaying == nil {
		def := true
		s.ResumePlaying = &def
	}
	if s.KnownChannelSourceIDs == nil {
		s.KnownChannelSourceIDs = []int{}
	}

	// Layout defaults. Mute/Channel Label preserve their exact pre-Layout
	// appearance (see the Settings struct's own doc comment); the
	// remaining position pointers just need *some* sensible starting point
	// for the first time a parent turns that element on from a fresh
	// install, matching the same center-point coordinate space the parent
	// app's drag-and-drop Layout screen itself uses.
	if s.MuteEnabled == nil {
		def := true
		s.MuteEnabled = &def
	}
	if s.MutePositionX == nil {
		def := 50.0 // today's fixed centered position
		s.MutePositionX = &def
	}
	if s.MutePositionY == nil {
		def := 50.0
		s.MutePositionY = &def
	}
	if s.ChannelLabelEnabled == nil {
		def := true
		s.ChannelLabelEnabled = &def
	}
	if s.ChannelLabelPositionX == nil {
		// The channel label (and Caption below) anchor from their LEFT edge,
		// not their center like the icon elements -- the position is where
		// the text STARTS, growing rightward/wrapping left-aligned, matching
		// how a real channel name or caption is actually anchored (and
		// matching this field's own pre-Layout `left: 16px` CSS). A center
		// anchor was tried first and reverted: a long name/title centered on
		// a point near an edge clips symmetrically off BOTH sides of that
		// point, which is worse and less predictable than just running off
		// the far edge the way left-anchored text normally does.
		def := 6.0
		s.ChannelLabelPositionX = &def
	}
	if s.ChannelLabelPositionY == nil {
		def := 90.0
		s.ChannelLabelPositionY = &def
	}
	if s.ScrubPositionY == nil {
		def := 95.0
		s.ScrubPositionY = &def
	}
	if s.FavoritePositionX == nil {
		// Approximates the fixed top-left position it shipped with. Center-
		// anchored like the other icons (see ChannelLabelPositionX above for
		// why text elements are different) -- safe to sit this close to the
		// edge now that the button is icon-only, not the text pill it
		// shipped with originally.
		def := 20.0
		s.FavoritePositionX = &def
	}
	if s.FavoritePositionY == nil {
		def := 8.0
		s.FavoritePositionY = &def
	}
	if s.CaptionPositionX == nil {
		// Left-anchored, same reasoning as ChannelLabelPositionX above --
		// matches the same left margin so a title and the channel name
		// underneath it (or above it) line up on the same edge, the way a
		// real caption/username pairing usually does.
		def := 6.0
		s.CaptionPositionX = &def
	}
	if s.CaptionPositionY == nil {
		def := 80.0
		s.CaptionPositionY = &def
	}
	if s.PausePositionX == nil {
		def := 50.0
		s.PausePositionX = &def
	}
	if s.PausePositionY == nil {
		def := 32.0
		s.PausePositionY = &def
	}
}

func validate(s Settings) string {
	// "reverse" (oldest-first / "Newest Last") added for predictability --
	// some kids specifically need an unusual-but-stable order, not just
	// the two more commonly useful ones.
	if s.AllDefaultOrder != "shuffle" && s.AllDefaultOrder != "static" && s.AllDefaultOrder != "reverse" {
		return `allDefaultOrder must be "shuffle", "static", or "reverse"`
	}
	// "" is accepted -- the zero value from an older settings.json that
	// predates this field (or its own former "none"/"date" values), all
	// treated as "all" by cutoffDateForMode.
	if s.DefaultCutoffMode != "" && !cutoffModeRe.MatchString(s.DefaultCutoffMode) {
		return `defaultCutoffMode must be "today", "all", "custom", or a relative offset like "3d"/"2w"/"6mo"/"1y"`
	}
	return ""
}

func withCORS(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, PUT, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next(w, r)
	}
}

func settingsHandler(w http.ResponseWriter, r *http.Request) {
	mu.Lock()
	defer mu.Unlock()

	switch r.Method {
	case http.MethodGet:
		s, err := readSettings()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(s)

	case http.MethodPut:
		old, err := readSettings()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		var s Settings
		if err := json.NewDecoder(r.Body).Decode(&s); err != nil {
			http.Error(w, "invalid JSON body", http.StatusBadRequest)
			return
		}
		normalize(&s)
		if msg := validate(s); msg != "" {
			http.Error(w, msg, http.StatusBadRequest)
			return
		}
		if err := writeSettingsAtomic(s); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		// Best-effort: a parent "disabling" a channel here means "stop it
		// from reaching the kid feed", but they'll also expect it to stop
		// eating disk in the background -- so mirror the change onto
		// Pinchflat's own download_media toggle for that source too. Never
		// blocks or fails the settings save itself (which already
		// succeeded above): a channel with no matching Pinchflat source
		// (e.g. an imported library) or an unreachable Pinchflat just gets
		// logged and skipped, same "degrade gracefully" pattern as
		// generate.sh's quota pruning.
		syncDisabledChannelsToPinchflat(old.DisabledChannels, s.DisabledChannels)

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(s)

	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

// syncDisabledChannelsToPinchflat mirrors a disabledChannels change onto
// Pinchflat's own per-source download_media toggle: a channel newly added
// to the list gets download_media=false (stop downloading new media, don't
// just hide it from the kid feed); a channel newly removed gets it flipped
// back to true. Only the delta is touched, so a channel that was already
// disabled before this save isn't redundantly PATCHed every time.
func syncDisabledChannelsToPinchflat(oldDisabled, newDisabled []string) {
	oldSet := make(map[string]bool, len(oldDisabled))
	for _, ch := range oldDisabled {
		oldSet[ch] = true
	}
	newSet := make(map[string]bool, len(newDisabled))
	for _, ch := range newDisabled {
		newSet[ch] = true
	}

	for _, ch := range newDisabled {
		if !oldSet[ch] {
			setChannelDownloadMedia(ch, false)
		}
	}
	for _, ch := range oldDisabled {
		if !newSet[ch] {
			setChannelDownloadMedia(ch, true)
		}
	}
}

func setChannelDownloadMedia(channel string, download bool) {
	sourceID, err := lookupSourceByChannel(channel)
	if err != nil {
		log.Printf("disabledChannels sync: no Pinchflat source for channel %q, skipping download_media sync: %v", channel, err)
		return
	}
	val := "false"
	if download {
		val = "true"
	}
	if err := updateSourceViaPinchflat(sourceID, map[string]string{"download_media": val}); err != nil {
		log.Printf("disabledChannels sync: failed to set download_media=%s for channel %q (source=%d): %v", val, channel, sourceID, err)
	}
}

type pinchflatDeleteRequest struct {
	SourceID int `json:"sourceId"`
	MediaID  int `json:"mediaId"`
}

// pinchflatCSRFSessionForPath GETs an arbitrary Pinchflat page to obtain a
// CSRF token + the session cookie it was issued alongside -- Phoenix's
// default CSRF protection accepts the token via an `x-csrf-token` header
// (the same mechanism its own UI's JS uses for method="delete"/PATCH
// links) as long as it's paired with that same session cookie, and the
// token is tied to the session, not the specific page, so any page works
// as the source of the token for a follow-up state-changing request
// against a *different* route entirely. No login is involved; Pinchflat's
// basic-auth plug no-ops when unconfigured, same as it is here.
func pinchflatCSRFSessionForPath(path string) (*http.Client, string, error) {
	jar, err := cookiejar.New(nil)
	if err != nil {
		return nil, "", err
	}
	client := &http.Client{Jar: jar}

	getResp, err := client.Get(pinchflatBaseURL + path)
	if err != nil {
		return nil, "", fmt.Errorf("fetching %s for CSRF token: %w", path, err)
	}
	defer getResp.Body.Close()
	body, err := io.ReadAll(getResp.Body)
	if err != nil {
		return nil, "", fmt.Errorf("reading %s: %w", path, err)
	}
	if getResp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("%s returned %d", path, getResp.StatusCode)
	}

	match := csrfTokenRe.FindSubmatch(body)
	if match == nil {
		return nil, "", fmt.Errorf("csrf-token meta tag not found on %s", path)
	}
	return client, string(match[1]), nil
}

// pinchflatCSRFSession is pinchflatCSRFSessionForPath specialized for a
// source's own page -- kept as a thin wrapper since every per-source/
// per-media write below already calls it this way.
func pinchflatCSRFSession(sourceID int) (*http.Client, string, error) {
	return pinchflatCSRFSessionForPath(fmt.Sprintf("/sources/%d", sourceID))
}

// noRedirectClient reuses jar's cookies but never follows a redirect --
// Pinchflat's write routes below all redirect (302) on success, and only
// whether the write itself was accepted matters, not what the redirect
// target renders.
func noRedirectClient(jar http.CookieJar) *http.Client {
	return &http.Client{
		Jar: jar,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

// deleteMediaViaPinchflat deletes a media item's files through Pinchflat's
// own "Delete and Ignore" action instead of touching the filesystem
// ourselves -- see generate.sh's enforce_channel_quotas for why: a raw
// `rm` leaves Pinchflat's own DB thinking the file is still downloaded,
// which both understates disk usage in its UI and, worse, doesn't set
// the `prevent_download` flag that keeps it from being silently
// re-fetched on the source's next indexing pass.
func deleteMediaViaPinchflat(sourceID, mediaID int) error {
	client, csrfToken, err := pinchflatCSRFSession(sourceID)
	if err != nil {
		return err
	}

	deleteURL := fmt.Sprintf("%s/sources/%d/media/%d?prevent_download=true", pinchflatBaseURL, sourceID, mediaID)
	req, err := http.NewRequest(http.MethodDelete, deleteURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("x-csrf-token", csrfToken)

	delResp, err := noRedirectClient(client.Jar).Do(req)
	if err != nil {
		return fmt.Errorf("delete request failed: %w", err)
	}
	defer delResp.Body.Close()

	if delResp.StatusCode >= 400 {
		return fmt.Errorf("pinchflat returned %d for delete of source=%d media=%d", delResp.StatusCode, sourceID, mediaID)
	}
	return nil
}

// updateMediaItemViaPinchflat PATCHes a media item's editable fields
// through the same route (and same params shape -- form-encoded,
// `media_item[<field>]`) its own Edit form posts to, rather than writing
// to its DB directly. Confirmed from Pinchflat's own MediaItem.changeset
// that both `prevent_download` and `prevent_culling` are in its
// mass-assignment allowlist, so both are legal fields here.
func updateMediaItemViaPinchflat(sourceID, mediaID int, fields map[string]string) error {
	client, csrfToken, err := pinchflatCSRFSession(sourceID)
	if err != nil {
		return err
	}

	form := url.Values{}
	for k, v := range fields {
		form.Set(fmt.Sprintf("media_item[%s]", k), v)
	}

	updateURL := fmt.Sprintf("%s/sources/%d/media/%d", pinchflatBaseURL, sourceID, mediaID)
	req, err := http.NewRequest(http.MethodPatch, updateURL, strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("x-csrf-token", csrfToken)

	resp, err := noRedirectClient(client.Jar).Do(req)
	if err != nil {
		return fmt.Errorf("update request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return fmt.Errorf("pinchflat returned %d for update of source=%d media=%d", resp.StatusCode, sourceID, mediaID)
	}
	return nil
}

// forceDownloadViaPinchflat kicks off an immediate (re)download of a media
// item through Pinchflat's own force_download action. Confirmed from
// MediaDownloadWorker's actual guard logic that `force: true` bypasses
// `prevent_download` entirely (a `|| should_force` short-circuit) -- so
// this alone is enough to bring a previously deleted-and-ignored video
// back, without needing updateMediaItemViaPinchflat first. restoreVideoHandler
// still clears the flag too, so the item isn't left in a "forced past its
// own flag" state for every future sync.
func forceDownloadViaPinchflat(sourceID, mediaID int) error {
	client, csrfToken, err := pinchflatCSRFSession(sourceID)
	if err != nil {
		return err
	}

	forceURL := fmt.Sprintf("%s/sources/%d/media/%d/force_download", pinchflatBaseURL, sourceID, mediaID)
	req, err := http.NewRequest(http.MethodPost, forceURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("x-csrf-token", csrfToken)

	resp, err := noRedirectClient(client.Jar).Do(req)
	if err != nil {
		return fmt.Errorf("force_download request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return fmt.Errorf("pinchflat returned %d for force_download of source=%d media=%d", resp.StatusCode, sourceID, mediaID)
	}
	return nil
}

// updateSourceViaPinchflat PATCHes a Source's editable fields (title filter
// regex, min/max duration, download_media, etc.) through the same route
// and params shape (form-encoded, `source[<field>]`) its own Edit form
// posts to -- mirrors updateMediaItemViaPinchflat above, just targeting
// /sources/:id instead of /sources/:id/media/:id. Confirmed from
// Pinchflat's own Source.changeset that all of title_filter_regex,
// min_duration_seconds, max_duration_seconds, download_cutoff_date,
// retention_period_days, download_media, and enabled are in its
// mass-assignment allowlist, so this is legal for any of them, not just
// the ones control-api currently calls it with.
func updateSourceViaPinchflat(sourceID int, fields map[string]string) error {
	client, csrfToken, err := pinchflatCSRFSession(sourceID)
	if err != nil {
		return err
	}

	form := url.Values{}
	for k, v := range fields {
		form.Set(fmt.Sprintf("source[%s]", k), v)
	}

	updateURL := fmt.Sprintf("%s/sources/%d", pinchflatBaseURL, sourceID)
	req, err := http.NewRequest(http.MethodPatch, updateURL, strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("x-csrf-token", csrfToken)

	resp, err := noRedirectClient(client.Jar).Do(req)
	if err != nil {
		return fmt.Errorf("update request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return fmt.Errorf("pinchflat returned %d for update of source=%d", resp.StatusCode, sourceID)
	}
	return nil
}

// updateSettingsViaPinchflat PUTs Pinchflat's own global Settings singleton
// (`setting[<field>]`, form-encoded, mirroring its own Settings page form --
// confirmed live against a running instance: the form itself POSTs with a
// `_method=put` override, but issuing a real HTTP PUT directly to /settings,
// the same way updateSourceViaPinchflat issues a real PATCH rather than
// using method-override, works identically). Same CSRF mechanism as every
// other write here, just sourced from /settings' own page instead of a
// source's.
func updateSettingsViaPinchflat(fields map[string]string) error {
	client, csrfToken, err := pinchflatCSRFSessionForPath("/settings")
	if err != nil {
		return err
	}

	form := url.Values{}
	for k, v := range fields {
		form.Set(fmt.Sprintf("setting[%s]", k), v)
	}

	req, err := http.NewRequest(http.MethodPut, pinchflatBaseURL+"/settings", strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("x-csrf-token", csrfToken)

	resp, err := noRedirectClient(client.Jar).Do(req)
	if err != nil {
		return fmt.Errorf("update request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return fmt.Errorf("pinchflat returned %d for settings update", resp.StatusCode)
	}
	return nil
}

// sqliteEscapeString applies SQLite's one and only string-literal escape
// rule (double up embedded single quotes) -- the same approach
// generate.sh's lookup_pinchflat_media already uses in production against
// this same DB, including against the emoji/unicode filenames seen
// throughout this library. No other character is special inside a
// single-quoted SQLite string literal, so this is a complete escape, not
// a partial one.
func sqliteEscapeString(s string) string {
	return strings.ReplaceAll(s, "'", "''")
}

// lookupPinchflatMedia maps a manifest-relative video path (the same
// format used throughout manifest.json/settings.json, e.g.
// "shows/Rabbert/Season 2020/foo.mp4") to its Pinchflat media_item id +
// source_id, via a read-only query against Pinchflat's own SQLite DB --
// mirroring generate.sh's lookup_pinchflat_media, shelled out to the
// sqlite3 CLI rather than adding a Go SQL driver dependency (this service
// is otherwise stdlib-only).
//
// Paths under "imports/" are rejected before ever touching the DB --
// those are read-only import libraries, never Pinchflat-managed, and
// never touchable by any deletion path in this project (the same
// guarantee generate.sh's quota/orphan-sweep logic already gives them).
func lookupPinchflatMedia(relPath string) (sourceID, mediaID int, err error) {
	if strings.HasPrefix(relPath, "imports/") {
		return 0, 0, fmt.Errorf("%q is part of an imported library, not Pinchflat-managed -- not deletable through this action", relPath)
	}

	absPath := "/downloads/" + relPath
	query := fmt.Sprintf(
		"SELECT id, source_id FROM media_items WHERE media_filepath = '%s' LIMIT 1;",
		sqliteEscapeString(absPath),
	)

	out, err := exec.Command("sqlite3", "-readonly", "-separator", "|", pinchflatDBPath, query).Output()
	if err != nil {
		return 0, 0, fmt.Errorf("querying pinchflat db: %w", err)
	}

	line := strings.TrimSpace(string(out))
	if line == "" {
		return 0, 0, fmt.Errorf("no Pinchflat media_item found for %q", relPath)
	}

	parts := strings.SplitN(line, "|", 2)
	if len(parts) != 2 {
		return 0, 0, fmt.Errorf("unexpected sqlite output for %q: %q", relPath, line)
	}
	mediaID, idErr := strconv.Atoi(parts[0])
	sourceID, srcErr := strconv.Atoi(parts[1])
	if idErr != nil || srcErr != nil {
		return 0, 0, fmt.Errorf("unexpected sqlite output for %q: %q", relPath, line)
	}

	return sourceID, mediaID, nil
}

// lookupSourceByChannel maps a channel name (as it appears throughout
// manifest.json/settings.json -- the folder basename, e.g. "SpongeBob" or
// "Real Ranking Room (Cat videos)") to its Pinchflat source id, via the
// same custom_name-else-collection_name convention listDeletedVideos
// already uses for the reverse direction. No "imports/" guard is needed
// here the way lookupPinchflatMedia has one -- an imported library's
// channel name simply won't match any row, and callers already treat a
// not-found here as "nothing to sync," not an error.
func lookupSourceByChannel(channel string) (int, error) {
	query := fmt.Sprintf(
		"SELECT id FROM sources WHERE COALESCE(NULLIF(custom_name, ''), collection_name, '') = '%s' LIMIT 1;",
		sqliteEscapeString(channel),
	)
	out, err := exec.Command("sqlite3", "-readonly", pinchflatDBPath, query).Output()
	if err != nil {
		return 0, fmt.Errorf("querying pinchflat db: %w", err)
	}
	line := strings.TrimSpace(string(out))
	if line == "" {
		return 0, fmt.Errorf("no Pinchflat source found for channel %q", channel)
	}
	id, err := strconv.Atoi(line)
	if err != nil {
		return 0, fmt.Errorf("unexpected sqlite output for channel %q: %q", channel, line)
	}
	return id, nil
}

type channelSettings struct {
	Channel             string `json:"channel"`
	SourceID            int    `json:"sourceId"`
	TitleFilterRegex    string `json:"titleFilterRegex"`
	MinDurationSeconds  *int   `json:"minDurationSeconds"`
	MaxDurationSeconds  *int   `json:"maxDurationSeconds"`
	DownloadMedia       bool   `json:"downloadMedia"`
	RetentionPeriodDays *int   `json:"retentionPeriodDays"`
	// "YYYY-MM-DD", or "" if unset -- normalizeDate below truncates
	// whatever Ecto's :date type happens to store (already "YYYY-MM-DD" in
	// SQLite, but truncated defensively) to what an HTML date input expects.
	DownloadCutoffDate string `json:"downloadCutoffDate"`
	// Pinchflat's own `enabled` field -- a heavier off-switch than
	// DownloadMedia above: false stops this source from being indexed at
	// all (Pinchflat never even checks it for new videos), not just from
	// downloading whatever it finds. Independent of the parent app's
	// channel-picker Enable/Disable (which only touches DownloadMedia) --
	// see renderChannelSettings' "Channel status" toggle.
	Enabled bool `json:"enabled"`
}

// normalizeDate truncates a raw SQLite date/datetime value down to its
// "YYYY-MM-DD" prefix -- Ecto's :date type already stores exactly that in
// SQLite, but this guards against a datetime-shaped value defensively
// rather than assuming the column's exact runtime representation.
func normalizeDate(raw string) string {
	if len(raw) >= 10 {
		return raw[:10]
	}
	return raw
}

// listChannelSettings reads every Source's content-filter fields directly
// from Pinchflat's own DB -- same reasoning as listDeletedVideos below:
// Pinchflat is the actual source of truth for these, so there's nothing
// for Jolto to cache or keep in sync itself.
func listChannelSettings() ([]channelSettings, error) {
	const sep = "\x1f"
	query := `SELECT id,
		COALESCE(NULLIF(custom_name, ''), collection_name, ''),
		COALESCE(title_filter_regex, ''),
		COALESCE(min_duration_seconds, ''),
		COALESCE(max_duration_seconds, ''),
		download_media,
		COALESCE(retention_period_days, ''),
		COALESCE(download_cutoff_date, ''),
		enabled
		FROM sources
		ORDER BY 2;`

	out, err := exec.Command("sqlite3", "-readonly", "-separator", sep, pinchflatDBPath, query).Output()
	if err != nil {
		return nil, fmt.Errorf("querying pinchflat db: %w", err)
	}

	channels := []channelSettings{}
	for _, line := range strings.Split(strings.TrimRight(string(out), "\n"), "\n") {
		if line == "" {
			continue
		}
		parts := strings.Split(line, sep)
		if len(parts) != 9 {
			continue
		}
		id, err := strconv.Atoi(parts[0])
		if err != nil {
			continue
		}
		cs := channelSettings{
			SourceID:           id,
			Channel:            parts[1],
			TitleFilterRegex:   parts[2],
			DownloadMedia:      parts[5] == "1",
			DownloadCutoffDate: normalizeDate(parts[7]),
			Enabled:            parts[8] == "1",
		}
		if parts[3] != "" {
			if v, err := strconv.Atoi(parts[3]); err == nil {
				cs.MinDurationSeconds = &v
			}
		}
		if parts[4] != "" {
			if v, err := strconv.Atoi(parts[4]); err == nil {
				cs.MaxDurationSeconds = &v
			}
		}
		if parts[6] != "" {
			if v, err := strconv.Atoi(parts[6]); err == nil {
				cs.RetentionPeriodDays = &v
			}
		}
		channels = append(channels, cs)
	}
	return channels, nil
}

// applyDefaultsToNewChannels fills in a channel's min/max_duration_seconds
// from the global default the first time (and only the first time)
// channelsHandler ever sees that source, using settings.json's
// KnownChannelSourceIDs to remember which sources have already had their
// chance. Without that tracking, re-applying the default to any
// currently-null channel on every call would make it impossible for a
// parent to deliberately set one specific channel back to "no limit" once
// a global default exists -- it'd just get silently re-filled the next
// time the picker was opened.
//
// Mutates settings.KnownChannelSourceIDs in place and returns whether it
// grew (so the caller knows whether a write-back is needed) -- channels
// themselves are mutated in place too via the slice's addressable elements.
func applyDefaultsToNewChannels(channels []channelSettings, settings *Settings) bool {
	known := make(map[int]bool, len(settings.KnownChannelSourceIDs))
	for _, id := range settings.KnownChannelSourceIDs {
		known[id] = true
	}

	changed := false
	for i := range channels {
		ch := &channels[i]
		if known[ch.SourceID] {
			continue
		}

		fields := map[string]string{}
		if ch.MinDurationSeconds == nil && settings.DefaultMinDurationSeconds != nil {
			fields["min_duration_seconds"] = strconv.Itoa(*settings.DefaultMinDurationSeconds)
		}
		if ch.MaxDurationSeconds == nil && settings.DefaultMaxDurationSeconds != nil {
			fields["max_duration_seconds"] = strconv.Itoa(*settings.DefaultMaxDurationSeconds)
		}
		if ch.TitleFilterRegex == "" && settings.DefaultTitleFilterRegex != "" {
			fields["title_filter_regex"] = settings.DefaultTitleFilterRegex
		}
		if ch.RetentionPeriodDays == nil && settings.DefaultRetentionPeriodDays != nil {
			fields["retention_period_days"] = strconv.Itoa(*settings.DefaultRetentionPeriodDays)
		}
		if ch.DownloadCutoffDate == "" {
			mode, customDate := settings.DefaultCutoffMode, settings.DefaultCutoffDate
			if raw, hasOverride := channelCutoffOverride(ch.SourceID, ch.Channel); hasOverride {
				switch {
				case literalDateRe.MatchString(raw):
					mode, customDate = "custom", raw
				case cutoffModeRe.MatchString(raw):
					mode, customDate = raw, ""
				default:
					// Malformed override file (typo, stray text) -- log
					// and fall through to the global default rather than
					// silently treating it as "no cutoff."
					log.Printf("channel %q (source=%d): %s contains unrecognized value %q, ignoring", ch.Channel, ch.SourceID, channelCutoffOverrideFilename, raw)
				}
			}
			if date, ok := resolveCutoffDate(mode, customDate); ok {
				fields["download_cutoff_date"] = date
			}
		}
		if len(fields) > 0 {
			if err := updateSourceViaPinchflat(ch.SourceID, fields); err != nil {
				log.Printf("applying default duration/title-filter/retention/cutoff to new channel %q (source=%d) failed: %v", ch.Channel, ch.SourceID, err)
			} else {
				if v, ok := fields["min_duration_seconds"]; ok {
					n, _ := strconv.Atoi(v)
					ch.MinDurationSeconds = &n
				}
				if v, ok := fields["max_duration_seconds"]; ok {
					n, _ := strconv.Atoi(v)
					ch.MaxDurationSeconds = &n
				}
				if v, ok := fields["title_filter_regex"]; ok {
					ch.TitleFilterRegex = v
				}
				if v, ok := fields["retention_period_days"]; ok {
					n, _ := strconv.Atoi(v)
					ch.RetentionPeriodDays = &n
				}
				if v, ok := fields["download_cutoff_date"]; ok {
					ch.DownloadCutoffDate = v
				}
			}
		}

		settings.KnownChannelSourceIDs = append(settings.KnownChannelSourceIDs, ch.SourceID)
		known[ch.SourceID] = true
		changed = true
	}
	return changed
}

func channelsHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	mu.Lock()
	defer mu.Unlock()

	settings, err := readSettings()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	channels, err := listChannelSettings()
	if err != nil {
		log.Printf("listChannelSettings failed: %v", err)
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	if applyDefaultsToNewChannels(channels, &settings) {
		if err := writeSettingsAtomic(settings); err != nil {
			log.Printf("persisting knownChannelSourceIds failed: %v", err)
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(channels)
}

type channelSettingsUpdateRequest struct {
	SourceID            int    `json:"sourceId"`
	TitleFilterRegex    string `json:"titleFilterRegex"`
	MinDurationSeconds  *int   `json:"minDurationSeconds"`
	MaxDurationSeconds  *int   `json:"maxDurationSeconds"`
	RetentionPeriodDays *int   `json:"retentionPeriodDays"`
	// "YYYY-MM-DD", or "" to clear -- always sent (same reasoning as
	// TitleFilterRegex above), unlike the two *int fields which need a
	// nil-vs-empty distinction.
	DownloadCutoffDate string `json:"downloadCutoffDate"`
	// Plain bool, not *bool -- there's no "unset" state for Pinchflat's own
	// enabled column (NOT NULL DEFAULT true), so always sent, same
	// reasoning as DownloadCutoffDate above.
	Enabled bool `json:"enabled"`
}

// channelSettingsUpdateHandler PATCHes a Source's content filters through
// updateSourceViaPinchflat. A nil MinDurationSeconds/MaxDurationSeconds is
// sent through as an empty form value (Ecto's cast treats "" as nil for an
// optional integer field, the same as its own Edit form leaving the box
// blank) rather than omitting the key -- omitting it would leave whatever
// Pinchflat already has untouched instead of actually clearing it.
func channelSettingsUpdateHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPut {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var req channelSettingsUpdateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.SourceID <= 0 {
		http.Error(w, "invalid JSON body: expected {sourceId, titleFilterRegex, minDurationSeconds, maxDurationSeconds, retentionPeriodDays, downloadCutoffDate, enabled}", http.StatusBadRequest)
		return
	}

	fields := map[string]string{
		"title_filter_regex":   req.TitleFilterRegex,
		"download_cutoff_date": req.DownloadCutoffDate,
		"enabled":              strconv.FormatBool(req.Enabled),
	}
	if req.MinDurationSeconds != nil {
		fields["min_duration_seconds"] = strconv.Itoa(*req.MinDurationSeconds)
	} else {
		fields["min_duration_seconds"] = ""
	}
	if req.MaxDurationSeconds != nil {
		fields["max_duration_seconds"] = strconv.Itoa(*req.MaxDurationSeconds)
	} else {
		fields["max_duration_seconds"] = ""
	}
	if req.RetentionPeriodDays != nil {
		fields["retention_period_days"] = strconv.Itoa(*req.RetentionPeriodDays)
	} else {
		fields["retention_period_days"] = ""
	}

	if err := updateSourceViaPinchflat(req.SourceID, fields); err != nil {
		log.Printf("channel settings update failed for source=%d: %v", req.SourceID, err)
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

// readDownloadThroughputLimit reads Pinchflat's own global
// download_throughput_limit straight from its Settings singleton row
// (id=1 -- Pinchflat only ever has the one) -- same "Pinchflat is the
// source of truth, nothing to cache here" reasoning as listChannelSettings.
func readDownloadThroughputLimit() (string, error) {
	out, err := exec.Command("sqlite3", "-readonly", pinchflatDBPath,
		"SELECT COALESCE(download_throughput_limit, '') FROM settings WHERE id = 1;").Output()
	if err != nil {
		return "", fmt.Errorf("querying pinchflat db: %w", err)
	}
	return strings.TrimSpace(string(out)), nil
}

type pinchflatSettings struct {
	DownloadThroughputLimit string `json:"downloadThroughputLimit"`
}

// pinchflatSettingsHandler exposes the one global Pinchflat-native setting
// this app surfaces so far -- a separate route from /api/settings (this
// app's own settings.json) since this value lives in Pinchflat's own DB
// instead, same reasoning /api/channels is a separate route from
// /api/settings for the per-channel fields.
func pinchflatSettingsHandler(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		limit, err := readDownloadThroughputLimit()
		if err != nil {
			log.Printf("readDownloadThroughputLimit failed: %v", err)
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(pinchflatSettings{DownloadThroughputLimit: limit})

	case http.MethodPut:
		var req pinchflatSettings
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, "invalid JSON body: expected {downloadThroughputLimit}", http.StatusBadRequest)
			return
		}
		req.DownloadThroughputLimit = strings.TrimSpace(req.DownloadThroughputLimit)
		if req.DownloadThroughputLimit != "" && !throughputLimitRe.MatchString(req.DownloadThroughputLimit) {
			http.Error(w, `downloadThroughputLimit must be blank (no limit) or a yt-dlp rate like "500K"/"4.2M"`, http.StatusBadRequest)
			return
		}
		if err := updateSettingsViaPinchflat(map[string]string{"download_throughput_limit": req.DownloadThroughputLimit}); err != nil {
			log.Printf("pinchflat settings update failed: %v", err)
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(req)

	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

type deletedVideo struct {
	SourceID  int    `json:"sourceId"`
	MediaID   int    `json:"mediaId"`
	Title     string `json:"title"`
	Channel   string `json:"channel"`
	YoutubeID string `json:"youtubeId"`
	UpdatedAt string `json:"updatedAt"`
}

// listDeletedVideos queries Pinchflat's own DB for every media item this
// app has deleted-and-ignored (prevent_download = 1), rather than keeping
// a separate log here -- a log would drift the moment anyone deletes or
// restores something through Pinchflat's own UI directly instead of
// through this app, and Pinchflat is the actual source of truth for what
// it will or won't redownload anyway.
//
// media_filepath/thumbnail_filepath are both wiped to null by Pinchflat's
// own delete_media_files (confirmed from its source), so there's no local
// file or thumbnail left for a deleted item -- title/channel/updated_at is
// all that's left in the row, plus the video's original YouTube ID
// (media_id), which the parent app uses to pull a thumbnail straight from
// YouTube's own CDN instead of anything local.
//
// updated_at (Ecto's standard timestamp, bumped by any field change) is
// used as a delete-date proxy rather than a real deleted_at column, which
// doesn't exist -- accurate here specifically because nothing else should
// be touching a prevent_download=1 row afterward.
func listDeletedVideos() ([]deletedVideo, error) {
	const sep = "\x1f" // unit separator -- won't collide with real titles/names
	query := `SELECT mi.id, mi.source_id, mi.title, mi.media_id, mi.updated_at,
		COALESCE(NULLIF(s.custom_name, ''), s.collection_name, '')
		FROM media_items mi JOIN sources s ON s.id = mi.source_id
		WHERE mi.prevent_download = 1
		ORDER BY mi.updated_at DESC;`

	out, err := exec.Command("sqlite3", "-readonly", "-separator", sep, pinchflatDBPath, query).Output()
	if err != nil {
		return nil, fmt.Errorf("querying pinchflat db: %w", err)
	}

	videos := []deletedVideo{}
	for _, line := range strings.Split(strings.TrimRight(string(out), "\n"), "\n") {
		if line == "" {
			continue
		}
		parts := strings.Split(line, sep)
		if len(parts) != 6 {
			continue
		}
		mediaID, idErr := strconv.Atoi(parts[0])
		sourceID, srcErr := strconv.Atoi(parts[1])
		if idErr != nil || srcErr != nil {
			continue
		}
		videos = append(videos, deletedVideo{
			MediaID:   mediaID,
			SourceID:  sourceID,
			Title:     parts[2],
			YoutubeID: parts[3],
			UpdatedAt: parts[4],
			Channel:   parts[5],
		})
	}
	return videos, nil
}

func deletedVideosHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	videos, err := listDeletedVideos()
	if err != nil {
		log.Printf("listDeletedVideos failed: %v", err)
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(videos)
}

type restoreRequest struct {
	SourceID int `json:"sourceId"`
	MediaID  int `json:"mediaId"`
}

// restoreVideoHandler undoes a previous delete-and-ignore: clears
// prevent_download (so ordinary future syncs stop skipping it -- not
// strictly required for the redownload below to happen, since
// force_download bypasses the flag regardless, but leaves the item in the
// state it would've been in had it never been deleted) and then kicks off
// an immediate redownload.
func restoreVideoHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var req restoreRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.SourceID <= 0 || req.MediaID <= 0 {
		http.Error(w, "invalid JSON body: expected {sourceId, mediaId} as positive integers", http.StatusBadRequest)
		return
	}

	if err := updateMediaItemViaPinchflat(req.SourceID, req.MediaID, map[string]string{"prevent_download": "false"}); err != nil {
		log.Printf("restore (clear prevent_download) failed for source=%d media=%d: %v", req.SourceID, req.MediaID, err)
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	if err := forceDownloadViaPinchflat(req.SourceID, req.MediaID); err != nil {
		log.Printf("restore (force_download) failed for source=%d media=%d: %v", req.SourceID, req.MediaID, err)
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

type favoriteRequest struct {
	Path     string `json:"path"`
	Favorite bool   `json:"favorite"`
}

// favoriteHandler protects a video from Pinchflat's own Retention Period
// culling by setting its native prevent_culling flag directly (the same
// field/route its own Edit page writes to) -- not a separate list in
// settings.json, so there's exactly one source of truth for "is this
// favorited" and it's the same one Pinchflat itself enforces.
// generate.sh's quota sweep reads this same flag straight from Pinchflat's
// DB for the same reason.
func favoriteHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var req favoriteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.Path) == "" {
		http.Error(w, "invalid JSON body: expected {path, favorite}", http.StatusBadRequest)
		return
	}

	sourceID, mediaID, err := lookupPinchflatMedia(req.Path)
	if err != nil {
		log.Printf("favorite lookup failed for %q: %v", req.Path, err)
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}

	preventCulling := "false"
	if req.Favorite {
		preventCulling = "true"
	}
	if err := updateMediaItemViaPinchflat(sourceID, mediaID, map[string]string{"prevent_culling": preventCulling}); err != nil {
		log.Printf("favorite update failed for %q (source=%d media=%d): %v", req.Path, sourceID, mediaID, err)
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

type deleteFileRequest struct {
	Path string `json:"path"`
}

// deleteFileHandler is the "free up space" action from the parent app's
// hidden-videos manager: given a manifest-relative path, look up its
// Pinchflat identity and delete it the same proven way quota-pruning
// does (deleteMediaViaPinchflat), rather than duplicating that logic.
func deleteFileHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req deleteFileRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.Path) == "" {
		http.Error(w, "invalid JSON body: expected {path}", http.StatusBadRequest)
		return
	}

	sourceID, mediaID, err := lookupPinchflatMedia(req.Path)
	if err != nil {
		log.Printf("delete-file lookup failed for %q: %v", req.Path, err)
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}

	if err := deleteMediaViaPinchflat(sourceID, mediaID); err != nil {
		log.Printf("delete-file failed for %q (source=%d media=%d): %v", req.Path, sourceID, mediaID, err)
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func pinchflatDeleteMediaHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req pinchflatDeleteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.SourceID <= 0 || req.MediaID <= 0 {
		http.Error(w, "invalid JSON body: expected {sourceId, mediaId} as positive integers", http.StatusBadRequest)
		return
	}

	if err := deleteMediaViaPinchflat(req.SourceID, req.MediaID); err != nil {
		log.Printf("pinchflat-delete-media failed for source=%d media=%d: %v", req.SourceID, req.MediaID, err)
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func main() {
	if err := os.MkdirAll(filepath.Dir(settingsPath), 0755); err != nil {
		log.Fatal(err)
	}
	http.HandleFunc("/api/settings", withCORS(settingsHandler))
	http.HandleFunc("/api/channels", withCORS(channelsHandler))
	http.HandleFunc("/api/channels/settings", withCORS(channelSettingsUpdateHandler))
	http.HandleFunc("/api/pinchflat-settings", withCORS(pinchflatSettingsHandler))
	http.HandleFunc("/api/videos/delete-file", withCORS(deleteFileHandler))
	http.HandleFunc("/api/videos/favorite", withCORS(favoriteHandler))
	http.HandleFunc("/api/videos/deleted", withCORS(deletedVideosHandler))
	http.HandleFunc("/api/videos/restore", withCORS(restoreVideoHandler))
	// Internal-only: no CORS wrapper, called container-to-container by
	// manifest-generator, never by a browser.
	http.HandleFunc("/internal/pinchflat-delete-media", pinchflatDeleteMediaHandler)
	log.Println("control-api listening on :6066")
	log.Fatal(http.ListenAndServe(":6066", nil))
}
