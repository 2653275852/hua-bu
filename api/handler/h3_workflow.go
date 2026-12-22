package handler

import (
    "encoding/json"
    "net/http"

    "github.com/tigerowo/infinite-canvas/service"
)

func AdminInstallH3Workflows(w http.ResponseWriter, r *http.Request) {
    var input struct { BridgeID string `json:"bridgeId"` }
    if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&input); err != nil {
        Fail(w, "H3 工作流安装参数无效")
        return
    }
    settings, err := service.InstallH3WorkflowChannel(input.BridgeID)
    if err != nil { FailError(w, err); return }
    OK(w, settings)
}
