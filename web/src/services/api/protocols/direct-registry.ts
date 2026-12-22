/**
 * 文件职责：实现前端服务与 API 客户端中的直连、注册表职责。
 */

import type { DirectAIProvider } from "@/lib/model-channel";
import { apimartDirectProtocol } from "./apimart";
import { arkDirectProtocol } from "./ark";
import { autodlDirectProtocol } from "./autodl";
import { kieDirectProtocol } from "./kie";
import { tokenDanceDirectProtocol } from "./tokendance";
import type { DirectProtocolAdapter } from "./types";

export const directProtocolAdapters: Readonly<Record<DirectAIProvider, DirectProtocolAdapter>> = {
    kie: kieDirectProtocol,
    apimart: apimartDirectProtocol,
    autodl: autodlDirectProtocol,
    ark: arkDirectProtocol,
    tokendance: tokenDanceDirectProtocol,
};
