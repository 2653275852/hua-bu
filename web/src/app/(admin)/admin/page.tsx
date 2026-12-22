/**
 * 文件职责：将管理后台根路径重定向到默认的用户管理页面。
 */

import { redirect } from "next/navigation";

export default function AdminPage() {
    redirect("/admin/users");
}
