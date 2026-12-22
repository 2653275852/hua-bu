/**
 * 文件职责：实现前端服务与 API 客户端中的额度职责。
 */

import { apiGet } from "@/services/api/request";

export type CreditLog = {
    id: string;
    type: "admin_adjust" | "ai_consume" | "ai_refund";
    amount: number;
    balance: number;
    remark: string;
    createdAt: string;
};

export type CreditLogList = {
    items: CreditLog[];
    total: number;
};

export function fetchCreditLogs(token: string, page = 1, pageSize = 20) {
    return apiGet<CreditLogList>("/huabu/api/v1/credit-logs", { page, pageSize }, token);
}
