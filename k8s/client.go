package k8sutil

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os/exec"
	"strings"
)

type PodInfo struct {
	Name       string   `json:"name"`
	Namespace  string   `json:"namespace"`
	Status     string   `json:"status"`
	Containers []string `json:"containers"`
}

func ListNamespaces() ([]string, error) {
	cmd := exec.Command("kubectl", "get", "namespaces", "-o", "json")
	output, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("kubectl error: %s", string(err.(*exec.ExitError).Stderr))
	}

	var result struct {
		Items []struct {
			Metadata struct {
				Name string `json:"name"`
			} `json:"metadata"`
		} `json:"items"`
	}
	if err := json.Unmarshal(output, &result); err != nil {
		return nil, fmt.Errorf("parse error: %w", err)
	}

	names := make([]string, len(result.Items))
	for i, item := range result.Items {
		names[i] = item.Metadata.Name
	}
	return names, nil
}

func ListPods(namespace, labelSelector string) ([]PodInfo, error) {
	args := []string{"get", "pods"}
	if namespace != "" {
		args = append(args, "-n", namespace)
	}
	if labelSelector != "" {
		args = append(args, "-l", labelSelector)
	}
	args = append(args, "-o", "json")

	cmd := exec.Command("kubectl", args...)
	output, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("kubectl error: %s", string(err.(*exec.ExitError).Stderr))
	}

	var result struct {
		Items []struct {
			Metadata struct {
				Name      string `json:"name"`
				Namespace string `json:"namespace"`
			} `json:"metadata"`
			Status struct {
				Phase             string `json:"phase"`
				ContainerStatuses []struct {
					Name  string `json:"name"`
					Ready bool   `json:"ready"`
				} `json:"containerStatuses"`
			} `json:"status"`
			Spec struct {
				Containers []struct {
					Name string `json:"name"`
				} `json:"containers"`
			} `json:"spec"`
		} `json:"items"`
	}
	if err := json.Unmarshal(output, &result); err != nil {
		return nil, fmt.Errorf("parse error: %w", err)
	}

	pods := make([]PodInfo, len(result.Items))
	for i, item := range result.Items {
		var containers []string
		for _, c := range item.Spec.Containers {
			containers = append(containers, c.Name)
		}
		pods[i] = PodInfo{
			Name:       item.Metadata.Name,
			Namespace:  item.Metadata.Namespace,
			Status:     item.Status.Phase,
			Containers: containers,
		}
	}
	return pods, nil
}

func GetLogs(namespace, labelSelector, container string, tailLines int) ([]string, error) {
	args := buildLogArgs(namespace, labelSelector, container, tailLines, false)
	cmd := exec.Command("kubectl", args...)
	output, err := cmd.CombinedOutput()
	if err != nil {
		return nil, fmt.Errorf("kubectl logs error: %s", string(output))
	}
	result := strings.TrimSpace(string(output))
	if result == "" {
		return []string{}, nil
	}
	return strings.Split(result, "\n"), nil
}

func StreamLogs(namespace, labelSelector, container string, tailLines int, output chan<- string, stop <-chan struct{}) error {
	args := buildLogArgs(namespace, labelSelector, container, tailLines, true)
	cmd := exec.Command("kubectl", args...)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return fmt.Errorf("stdout pipe: %w", err)
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return fmt.Errorf("stderr pipe: %w", err)
	}

	if err := cmd.Start(); err != nil {
		return fmt.Errorf("start kubectl logs -f: %w", err)
	}

	go func() {
		<-stop
		cmd.Process.Kill()
	}()

	go func() {
		defer cmd.Process.Kill()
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

func buildLogArgs(namespace, labelSelector, container string, tailLines int, follow bool) []string {
	args := []string{"logs"}
	if namespace != "" {
		args = append(args, "-n", namespace)
	}
	if labelSelector != "" {
		args = append(args, "-l", labelSelector)
	}
	if container != "" {
		args = append(args, "-c", container)
	}
	if labelSelector != "" {
		args = append(args, "--prefix")
	}
	args = append(args, fmt.Sprintf("--tail=%d", tailLines))
	if follow {
		args = append(args, "-f")
	}
	return args
}
