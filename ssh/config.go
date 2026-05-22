package sshutil

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"sync"
)

type ServerConfig struct {
	Name     string `json:"name"`
	IP       string `json:"ip"`
	Port     int    `json:"port"`
	User     string `json:"user"`
	Password string `json:"password"`
	KeyFile  string `json:"keyFile"`
}

type ServerInfo struct {
	Name    string `json:"name"`
	IP      string `json:"ip"`
	Port    int    `json:"port"`
	User    string `json:"user"`
	KeyFile string `json:"keyFile"`
}

type ConfigStore struct {
	mu      sync.RWMutex
	path    string
	servers []ServerConfig
}

func NewConfigStore() (*ConfigStore, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		dir = os.TempDir()
	}
	dir = filepath.Join(dir, "logcat")
	os.MkdirAll(dir, 0755)

	cs := &ConfigStore{
		path: filepath.Join(dir, "servers.json"),
	}
	cs.load()
	return cs, nil
}

func (cs *ConfigStore) load() {
	cs.mu.Lock()
	defer cs.mu.Unlock()

	data, err := os.ReadFile(cs.path)
	if err != nil {
		cs.servers = []ServerConfig{}
		return
	}

	var encrypted struct {
		Data string `json:"data"`
	}
	json.Unmarshal(data, &encrypted)

	key := deriveKey()
	plain, err := decrypt(encrypted.Data, key)
	if err != nil {
		cs.servers = []ServerConfig{}
		return
	}

	json.Unmarshal([]byte(plain), &cs.servers)
}

func (cs *ConfigStore) save() error {
	cs.mu.RLock()
	servers := cs.servers
	cs.mu.RUnlock()

	plain, err := json.Marshal(servers)
	if err != nil {
		return err
	}

	key := deriveKey()
	encrypted, err := encrypt(string(plain), key)
	if err != nil {
		return err
	}

	wrapper := struct {
		Data string `json:"data"`
	}{Data: encrypted}

	data, err := json.Marshal(wrapper)
	if err != nil {
		return err
	}

	return os.WriteFile(cs.path, data, 0644)
}

func (cs *ConfigStore) List() []ServerInfo {
	cs.mu.RLock()
	defer cs.mu.RUnlock()

	result := make([]ServerInfo, len(cs.servers))
	for i, s := range cs.servers {
		result[i] = ServerInfo{
			Name:    s.Name,
			IP:      s.IP,
			Port:    s.Port,
			User:    s.User,
			KeyFile: s.KeyFile,
		}
	}
	return result
}

func (cs *ConfigStore) Get(name string) *ServerConfig {
	cs.mu.RLock()
	defer cs.mu.RUnlock()

	for _, s := range cs.servers {
		if s.Name == name {
			c := s
			return &c
		}
	}
	return nil
}

func (cs *ConfigStore) Save(config ServerConfig) error {
	cs.mu.Lock()
	for i, s := range cs.servers {
		if s.Name == config.Name {
			cs.servers[i] = config
			cs.mu.Unlock()
			return cs.save()
		}
	}
	cs.servers = append(cs.servers, config)
	cs.mu.Unlock()
	return cs.save()
}

func (cs *ConfigStore) Delete(name string) error {
	cs.mu.Lock()
	for i, s := range cs.servers {
		if s.Name == name {
			cs.servers = append(cs.servers[:i], cs.servers[i+1:]...)
			break
		}
	}
	cs.mu.Unlock()
	return cs.save()
}

func deriveKey() []byte {
	host, _ := os.Hostname()
	hash := sha256.Sum256([]byte("logcat-salt-v1-" + host))
	return hash[:]
}

func encrypt(plaintext string, key []byte) (string, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	aesgcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, aesgcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	ciphertext := aesgcm.Seal(nonce, nonce, []byte(plaintext), nil)
	return base64.StdEncoding.EncodeToString(ciphertext), nil
}

func decrypt(encoded string, key []byte) (string, error) {
	if encoded == "" {
		return "[]", nil
	}
	ciphertext, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	aesgcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonceSize := aesgcm.NonceSize()
	if len(ciphertext) < nonceSize {
		return "", err
	}
	nonce, ciphertext := ciphertext[:nonceSize], ciphertext[nonceSize:]
	plain, err := aesgcm.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}
