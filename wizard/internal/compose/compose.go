// Package compose runs `docker compose up -d` for the user and lets the
// wizard UI poll for progress instead of blocking the HTTP request for
// however long image pulls take.
package compose

import (
	"bufio"
	"io"
	"os/exec"
	"strings"
	"sync"
)

type Job struct {
	mu     sync.Mutex
	lines  []string
	done   bool
	errMsg string
}

func (j *Job) appendLine(s string) {
	j.mu.Lock()
	defer j.mu.Unlock()
	j.lines = append(j.lines, s)
}

func (j *Job) finish(errMsg string) {
	j.mu.Lock()
	defer j.mu.Unlock()
	j.done = true
	j.errMsg = errMsg
}

func (j *Job) Status() (output string, done bool, errMsg string) {
	j.mu.Lock()
	defer j.mu.Unlock()
	return strings.Join(j.lines, "\n"), j.done, j.errMsg
}

var (
	current   *Job
	currentMu sync.Mutex
)

// Launch starts `docker compose up -d` in repoPath in the background and
// returns immediately with a Job the caller can poll via Status().
func Launch(repoPath string) *Job {
	job := &Job{}

	currentMu.Lock()
	current = job
	currentMu.Unlock()

	go func() {
		cmd := exec.Command("docker", "compose", "up", "-d")
		cmd.Dir = repoPath

		stdout, err := cmd.StdoutPipe()
		if err != nil {
			job.finish(err.Error())
			return
		}
		cmd.Stderr = cmd.Stdout // interleave, order matters more than the split here

		if err := cmd.Start(); err != nil {
			job.finish(err.Error())
			return
		}

		scanner := bufio.NewScanner(stdout)
		scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
		for scanner.Scan() {
			job.appendLine(scanner.Text())
		}
		if err := scanner.Err(); err != nil && err != io.EOF {
			job.appendLine("(log reader error: " + err.Error() + ")")
		}

		if err := cmd.Wait(); err != nil {
			job.finish(err.Error())
			return
		}
		job.finish("")
	}()

	return job
}

func Current() *Job {
	currentMu.Lock()
	defer currentMu.Unlock()
	return current
}
