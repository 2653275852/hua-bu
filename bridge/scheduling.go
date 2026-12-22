package main

import "context"

// Resume existing prompt IDs before this gate (see resumeDurableJobs). Only
// unclaimed work competes for an idle backend; never move submitted prompts.
func pollIdleRequest(ctx context.Context, options bridgeOptions, store *recoveryStore, worker comfyWorkerConfig) (*bridgeRequest, error) {
	queue, err := readComfyQueue(ctx, options.Comfy)
	if err != nil {
		return nil, err
	}
	if len(queue.Running) != 0 || len(queue.Pending) != 0 {
		return nil, nil
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return pollRequest(options, store, "execute", &worker)
}
