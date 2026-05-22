package sshutil

import (
	"bufio"
	"fmt"
	"io"
	"strings"

	"golang.org/x/crypto/ssh"
)

func Tail(client *ssh.Client, filePath string, lines int) ([]string, error) {
	session, err := client.NewSession()
	if err != nil {
		return nil, fmt.Errorf("create session: %w", err)
	}
	defer session.Close()

	cmd := fmt.Sprintf("tail -n %d %s 2>&1", lines, escapePath(filePath))
	output, err := session.CombinedOutput(cmd)
	if err != nil {
		return nil, fmt.Errorf("tail command failed: %s", string(output))
	}

	result := strings.TrimSpace(string(output))
	if result == "" {
		return []string{}, nil
	}
	return strings.Split(result, "\n"), nil
}

func TailFollow(client *ssh.Client, filePath string, lines int, output chan<- string, stop <-chan struct{}) error {
	session, err := client.NewSession()
	if err != nil {
		return fmt.Errorf("create session: %w", err)
	}

	stdout, err := session.StdoutPipe()
	if err != nil {
		session.Close()
		return fmt.Errorf("stdout pipe: %w", err)
	}

	stderr, err := session.StderrPipe()
	if err != nil {
		session.Close()
		return fmt.Errorf("stderr pipe: %w", err)
	}

	cmd := fmt.Sprintf("tail -f -n %d %s", lines, escapePath(filePath))
	if err := session.Start(cmd); err != nil {
		session.Close()
		return fmt.Errorf("start tail -f: %w", err)
	}

	go func() {
		<-stop
		session.Close()
	}()

	go func() {
		defer session.Close()
		scanner := bufio.NewScanner(io.MultiReader(stdout, stderr))
		for scanner.Scan() {
			select {
			case <-stop:
				return
			case output <- scanner.Text():
			}
		}
	}()

	return nil
}

func escapePath(path string) string {
	path = strings.ReplaceAll(path, "'", "'\\''")
	return "'" + path + "'"
}
