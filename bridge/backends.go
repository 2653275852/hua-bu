package main

import "strings"

// The complete configured list remains on each worker for recovery and output routing.
func comfyEndpointAllowed(options bridgeOptions, endpoint string) bool {
	if endpoint == options.Comfy {
		return true
	}
	for _, peer := range options.ComfyPeers {
		if peer == endpoint {
			return true
		}
	}
	return false
}

func (store *recoveryStore) setAllowedBackends(endpoints []string) {
	next := make(map[string]struct{}, len(endpoints))
	for _, endpoint := range endpoints {
		endpoint = strings.TrimRight(strings.TrimSpace(endpoint), "/")
		if endpoint != "" {
			next[endpoint] = struct{}{}
		}
	}
	store.backendsMu.Lock()
	store.allowedBackends = next
	store.backendsMu.Unlock()
}

func (store *recoveryStore) backendAllowed(endpoint string) bool {
	endpoint = strings.TrimRight(strings.TrimSpace(endpoint), "/")
	store.backendsMu.RLock()
	_, ok := store.allowedBackends[endpoint]
	store.backendsMu.RUnlock()
	return ok
}
