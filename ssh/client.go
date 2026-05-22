package sshutil

import (
	"fmt"
	"io"
	"net"
	"os"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"
)

type ClientManager struct {
	mu      sync.RWMutex
	clients map[string]*ssh.Client
}

func NewClientManager() *ClientManager {
	return &ClientManager{
		clients: make(map[string]*ssh.Client),
	}
}

func (cm *ClientManager) Connect(config ServerConfig) error {
	cm.mu.Lock()
	defer cm.mu.Unlock()

	if existing, ok := cm.clients[config.Name]; ok {
		existing.Close()
	}

	authMethods := buildAuthMethods(config)

	sshConfig := &ssh.ClientConfig{
		User:            config.User,
		Auth:            authMethods,
		HostKeyCallback: ssh.InsecureIgnoreHostKey(),
		Timeout:         10 * time.Second,
	}

	addr := net.JoinHostPort(config.IP, fmt.Sprintf("%d", config.Port))
	client, err := ssh.Dial("tcp", addr, sshConfig)
	if err != nil {
		return fmt.Errorf("SSH connection failed: %w", err)
	}

	cm.clients[config.Name] = client
	return nil
}

func buildAuthMethods(config ServerConfig) []ssh.AuthMethod {
	var methods []ssh.AuthMethod
	foundKeys := false

	// 1. Try SSH agent (Pageant / OpenSSH agent) — what Termius uses on Windows
	if agentConn := connectToAgent(); agentConn != nil {
		agentClient := agent.NewClient(agentConn)
		signers, err := agentClient.Signers()
		if err == nil && len(signers) > 0 {
			methods = append(methods, ssh.PublicKeys(signers...))
			foundKeys = true
		}
	}

	// 2. Try file-based keys (specified key or default known paths)
	keyPaths := []string{}
	if config.KeyFile != "" {
		keyPaths = append(keyPaths, config.KeyFile)
	}
	keyPaths = append(keyPaths, defaultKeyPaths()...)

	for _, keyPath := range keyPaths {
		key, err := os.ReadFile(keyPath)
		if err != nil {
			continue
		}
		// Try without passphrase first, then with password as passphrase
		signer, err := ssh.ParsePrivateKey(key)
		if err != nil {
			if config.Password != "" && strings.Contains(err.Error(), "passphrase") {
				signer, err = ssh.ParsePrivateKeyWithPassphrase(key, []byte(config.Password))
			}
			if err != nil {
				continue
			}
		}
		methods = append(methods, ssh.PublicKeys(signer))
		foundKeys = true
	}

	// 3. Keyboard-interactive auth (most servers use this, not "password")
	if config.Password != "" {
		methods = append(methods, ssh.Password(config.Password))
		methods = append(methods, ssh.KeyboardInteractive(func(user, instruction string, questions []string, echos []bool) ([]string, error) {
			answers := make([]string, len(questions))
			for i := range questions {
				answers[i] = config.Password
			}
			return answers, nil
		}))
	} else if !foundKeys {
		// Only ask for keyboard-interactive if we have no keys and no password
		methods = append(methods, ssh.KeyboardInteractive(func(user, instruction string, questions []string, echos []bool) ([]string, error) {
			return nil, fmt.Errorf("no password or key available")
		}))
	}

	return methods
}

type readWriteCloser interface {
	io.Reader
	io.Writer
	io.Closer
}

func connectToAgent() readWriteCloser {
	sock := os.Getenv("SSH_AUTH_SOCK")
	if sock != "" {
		conn, err := net.DialTimeout("unix", sock, 2*time.Second)
		if err == nil {
			return conn
		}
	}
	return tryWindowsAgent()
}

func defaultKeyPaths() []string {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil
	}
	return []string{
		home + "/.ssh/id_ed25519",
		home + "/.ssh/id_rsa",
		home + "/.ssh/id_ecdsa",
	}
}

func (cm *ClientManager) Get(name string) (*ssh.Client, error) {
	cm.mu.RLock()
	defer cm.mu.RUnlock()

	client, ok := cm.clients[name]
	if !ok {
		return nil, fmt.Errorf("server %q not connected", name)
	}
	return client, nil
}

func (cm *ClientManager) IsConnected(name string) bool {
	cm.mu.RLock()
	defer cm.mu.RUnlock()
	_, ok := cm.clients[name]
	return ok
}

func (cm *ClientManager) Disconnect(name string) {
	cm.mu.Lock()
	defer cm.mu.Unlock()

	if client, ok := cm.clients[name]; ok {
		client.Close()
		delete(cm.clients, name)
	}
}

func (cm *ClientManager) DisconnectAll() {
	cm.mu.Lock()
	defer cm.mu.Unlock()

	for name, client := range cm.clients {
		client.Close()
		delete(cm.clients, name)
	}
}
